const COLLECTION_TYPE = 'collection',
  {
    WSDLParserFactory
  } = require('./WSDLParserFactory'),
  {
    Validator
  } = require('./Validator'),
  {
    XMLParser
  } = require('./XMLParser'),
  {
    WsdlToPostmanCollectionMapper
  } = require('./WsdlToPostmanCollectionMapper'),
  {
    WsdlToPostmanV3CollectionMapper
  } = require('./WsdlToPostmanV3CollectionMapper'),
  REQUEST_TYPES = {
    http: 'HTTP',
    soap: 'SOAP'
  },
  COLLECTION_NAME = 'Converted from WSDL',
  getOptions = require('./utils/options').getOptions,
  {
    getCollectionNameFromFileOrEmpty
  } = require('./utils/readInput'),
  {
    WSDLMerger
  } = require('./utils/WSDLMerger'),
  WsdlError = require('./WsdlError'),
  UserError = require('./UserError'),
  {
    TransactionValidator
  } = require('./TransactionValidator'),
  {
    resolveRemoteRefs
  } = require('./utils/WSDLRemoteResolver'),
  {
    assignComponentNamespaces,
    combineComponentPositions
  } = require('./utils/componentNamespaces');

/**
 * Class to validate and convert files with WSDL specification to Postman collection format.
 * @param {object} input Input object with format {data: <string>, type: <string>}
 * @param {object} options Contains some options to modify conversion result
 */
class SchemaPack {
  constructor(input, options = {}) {
    this.input = input;
    this.options = options;
    this.validationResult = null;
    this.wsdlObject = {};
    this.xmlParser = new XMLParser(this.options);
    this.validated = false;
    this.name = getCollectionNameFromFileOrEmpty(this.input);
    this.validate();
  }

  /**
   * Validates if provided input has a correct format and contents
   * @returns {object} A validation object with format {result: <boolean>, reason: <string>}
   */
  validate() {
    let result = new Validator().validate(this.input, this.xmlParser);
    if (this.input.type === 'folder') {
      this.input.data = result.xml.inputData;
      this.input.xmlFiles = result.xml.files;
    }
    else {
      this.parsedXML = result.parsedXML;
      this.input = {
        type: 'string',
        data: result.xml
      };
      if (this.parsedXML) {
        const wsdlParser = new WSDLParserFactory().getParser(this.input.data);
        let serviceInfo = wsdlParser.getServicesAndDocumentation(this.parsedXML);
        if (serviceInfo && serviceInfo.length === 1) {
          this.name = serviceInfo[0].name;
        }
      }
    }
    this.validationResult = result.valResult;
    this.validated = true;
    return this.validationResult;
  }

  /**
   * Run the Wsdl to postman collection process
   * @param {function} callback A function to excecute after conversion process finishes
   * @returns {function} A callback execution
   */
  convert(callback) {
    let postmanCollection,
      mapper,
      wsdlObject,
      collectionJSON;

    resolveRemoteRefs(this.input, this.xmlParser, this.options, (result) => {
      let { mergedFile, newParsed, err, loadedImports, componentPositions } = result;
      if (err) {
        return callback(null, {
          result: false,
          reason: err.name + ': ' + err.message
        });
      }
      this.input.data = mergedFile;
      if (newParsed) {
        this.parsedXML = newParsed;
        // The remote merge reads the folder merge's text, whose own components keep the folder's namespaces.
        this.componentPositions = combineComponentPositions(this.componentPositions, componentPositions);
        assignComponentNamespaces(this.parsedXML, this.componentPositions);
      }
      // Replaced, not appended, so repeated convert() calls don't pile up the same remote imports.
      this.remoteLoadedImports = loadedImports || [];
      const wsdlParser = new WSDLParserFactory().getParser(this.input.data),
        requestType = this.options.requestType || REQUEST_TYPES.http;
      if (!Object.values(REQUEST_TYPES).includes(requestType)) {
        return callback(new UserError('Provided requestType option is not supported. ' +
          `Options are ${Object.values(REQUEST_TYPES).join(', ')}`));
      }
      if (requestType === REQUEST_TYPES.soap) {
        return this.convertToV3Collection(wsdlParser, callback);
      }
      try {
        wsdlObject = wsdlParser.getWsdlObject(this.parsedXML, this.getLoadedImports());
        mapper = new WsdlToPostmanCollectionMapper(wsdlObject);
        postmanCollection = mapper.getPostmanCollection(this.options, this.xmlParser, this.name);
        collectionJSON = postmanCollection.toJSON();
      }
      catch (error) {
        return callback(error);
      }
      // this needs to be deleted as even if version is not specified to sdk,
      // it returns a version property with value set as undefined
      // this fails validation against v2.1 collection schema definition.
      delete collectionJSON.info.version;

      return callback(null, {
        result: true,
        output: [{
          type: COLLECTION_TYPE,
          data: collectionJSON
        }]
      });
    });
  }

  /**
   * Returns the wsdl:imports merged into the definition, by the folder merge and by the remote refs resolver
   * @returns {Array} the {namespace, location} of each loaded import
   */
  getLoadedImports() {
    return (this.loadedImports || []).concat(this.remoteLoadedImports || []);
  }

  /**
   * Converts the parsed definition into a v3 collection whose SOAP operations are soap-request items
   * @param {object} wsdlParser the parser for the definition version
   * @param {function} callback A function to excecute after conversion process finishes
   * @returns {function} A callback execution
   */
  convertToV3Collection(wsdlParser, callback) {
    let collectionDefinition,
      wsdlObject;
    try {
      wsdlObject = wsdlParser.getWsdlObject(this.parsedXML, this.getLoadedImports());
      collectionDefinition = new WsdlToPostmanV3CollectionMapper(wsdlObject)
        .getCollection(this.options, this.xmlParser, this.name);
    }
    catch (error) {
      return callback(error);
    }
    return callback(null, {
      result: true,
      output: [{
        type: COLLECTION_TYPE,
        collectionVersion: 'v3',
        data: collectionDefinition
      }],
      warnings: wsdlObject.log.warnings
    });
  }

  /**
   *
   * @description Returns the name and type of the conversion
   *
   * @param {*} callback return
   * @returns {object} type and name properties
   */
  getMetaData(callback) {
    if (!this.validationResult.result) {
      return callback(null, this.validationResult);
    }
    return callback(null, {
      result: true,
      name: this.name === '' ? COLLECTION_NAME : this.name,
      output: [{
        type: 'collection',
        name: this.name === '' ? COLLECTION_NAME : this.name
      }]
    });
  }

  /**
   *
   * @description Takes in a transaction object (meant to represent a Postman history object)
   *
   * @param {*} transactions RequestList
   * @param {*} callback return
   * @returns {boolean} validation
   */
  validateTransaction(transactions, callback) {
    const wsdlParser = new WSDLParserFactory().getParser(this.input.data),
      transactionValidator = new TransactionValidator(),
      wsdlObject = wsdlParser.getWsdlObject(this.parsedXML);
    let result;
    try {
      result = transactionValidator.validateTransaction(transactions, wsdlObject, this.xmlParser, this.options);
      callback(null, result);
    }
    catch (error) {
      callback(error);
    }
  }

  /**
   *
   * @description Merge the folder WSDL files into one and then validate that file
   *
   * @param {*} callback return
   * @returns {boolean} validation
   */
  mergeAndValidate(callback) {
    const wsdlMerger = new WSDLMerger();
    let validationResult,
      errReason;
    try {
      wsdlMerger.merge(this.input, this.xmlParser)
        .then((merged) => {
          this.input = {
            type: 'string',
            data: merged
          };
          this.loadedImports = wsdlMerger.loadedImports;
          validationResult = this.validate();
          if (validationResult.result) {
            this.parsedXML = this.xmlParser.parseToObject(merged);
            this.componentPositions = wsdlMerger.componentPositions;
            assignComponentNamespaces(this.parsedXML, this.componentPositions);
          }
          return callback(null, validationResult);
        })
        .catch((err) => {
          errReason = err instanceof WsdlError || err instanceof UserError ?
            err.message : 'Error while merging files.';
          this.validationResult = {
            result: false,
            reason: errReason,
            error: err
          };
          return callback(null, this.validationResult);
        });
    }
    catch (error) {
      callback(error);
    }
  }

  static getOptions(mode, criteria) {
    return getOptions(mode, criteria);
  }
}

module.exports = {
  SchemaPack
};
