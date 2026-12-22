const {
    XMLParser: FastXMLParser,
    XMLValidator
  } = require('fast-xml-parser'),
  XMLBuilder = require('fast-xml-builder').default,
  UserError = require('./UserError'),
  { fixComments } = require('./utils/textUtils'),
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_',
  // Entities are left as written, as fast-xml-parser 3 did; this also means a DOCTYPE never expands any.
  optionsForFastXMLParser = {
    ignoreAttributes: false,
    removeNSPrefix: false,
    parseTagValue: true,
    trimValues: true,
    processEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true
  };


/**
 * Class to validate inputObject.
 */
class XMLParser {
  constructor(processOptions) {
    this.attributePlaceHolder = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER;
    this.parserOptions = {
      ignoreAttributes: false,
      cdataPropName: '__cdata',
      format: true,
      indentBy: '  ',
      suppressEmptyNode: true,
      suppressBooleanAttributes: false,
      processEntities: false
    };
    // set indentation as tab provided option with the Tab as value
    if (processOptions && processOptions.indentCharacter) {
      if (typeof processOptions.indentCharacter === 'string' &&
        processOptions.indentCharacter.toLowerCase() === 'tab') {
        this.parserOptions.indentBy = '\t';
      }
    }
  }

  /**
   *  parse from string xml into js object
   * @param {string} xmlDocumentContent the binding operation object
   * @param {boolean} validateXML should validate the xml as well or not
   * @returns {object} the parsed object
   */
  parseToObject(xmlDocumentContent, validateXML = true) {
    if (!xmlDocumentContent) {
      throw new UserError('Provided WSDL definition is invalid.');
    }

    const fixedXML = fixComments(xmlDocumentContent);

    if (validateXML) {
      const validationResult = XMLValidator.validate(fixedXML, {
        allowBooleanAttributes: true
      });

      if (validationResult !== true) {
        throw new UserError('Provided WSDL definition is invalid XML.');
      }
    }

    let parsed = new FastXMLParser(optionsForFastXMLParser).parse(fixedXML);

    if (!parsed) {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    return parsed;
  }

  /**
   *  parse from string xml into js object
   * @param {string} xmlDocumentContent the binding operation object
   * @returns {object} the parsed object
   */
  safeParseToObject(xmlDocumentContent) {
    if (!xmlDocumentContent) {
      return '';
    }

    try {
      const parsed = new FastXMLParser(optionsForFastXMLParser).parse(fixComments(xmlDocumentContent));
      // fast-xml-parser 5 returns {} for text with no XML in it, where 3 threw.
      return parsed && typeof parsed === 'object' && Object.keys(parsed).length === 0 ? '' : parsed;
    }
    catch (_e) {
      // ignore errors while parsing data
      return '';
    }
  }

  /**
  * Takes a jsonObject and parses to xml
  * @param {object} jsonObject the object to convert into xml
  * @param {string} protocol  the protocol to implement the message default 'soap'
  * @returns {string} the xml representation of the object
  */
  parseObjectToXML(jsonObject) {
    if (jsonObject === null || jsonObject === undefined) {
      throw new UserError('Provided WSDL definition is invalid.');
    }
    let parser = new XMLBuilder(this.parserOptions),
      xml = parser.build(jsonObject);
    return xml;
  }
}

module.exports = {
  XMLParser
};
