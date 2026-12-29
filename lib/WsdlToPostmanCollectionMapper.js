const {
  getProtocolAndHost
} = require('./utils/urlUtils');

const XML = 'xml',
  { Collection } = require('postman-collection/lib/collection/collection'),
  { Header } = require('postman-collection/lib/collection/header'),
  { ItemGroup } = require('postman-collection/lib/collection/item-group'),
  { Item } = require('postman-collection/lib/collection/item'),
  { Response } = require('postman-collection/lib/collection/response'),
  { WsdlToPostmanCollectionBodyMapper } = require('./WsdlToPostmanCollectionBodyMapper'),
  {
    getEnvelopeBodyElement,
    getFaultDetailElement
  } = require('./utils/soapBindingMessage'),
  { getQNameLocal } = require('./utils/XMLParsedUtils'),
  UserError = require('../lib/UserError'),
  { SOAP12_PROTOCOL } = require('./constants/processConstants'),
  XML_CONTENT_TYPE = 'text/xml; charset=utf-8',
  SOAP12_CONTENT_TYPE = 'application/soap+xml; charset=utf-8',
  WSDL20_VERSION = '2.0',
  FOLDER_OPTIONS = {
    noFolders: 'No folders',
    portEndpoint: 'Port/Endpoint',
    service: 'Service'
  },
  keyByOption = {
    [FOLDER_OPTIONS.portEndpoint]: 'portKey',
    [FOLDER_OPTIONS.service]: 'serviceName'
  },
  DEFAULT_COLLECTION_NAME = 'WSDL To Postman Generated';

/**
 * Returns the name of the folder and base URL variable of an operation's port
 * @param {Operation} operation the WSDL operation
 * @returns {string} its portKey; the port name for an operation built without one
 */
function getPortKey(operation) {
  return operation.portKey ? operation.portKey : operation.portName;
}

/**
 * Class to map a json parsed WSDL object to a PostmanCollection object
 * @param {object} wsdlObject Contains parsed data from a xml document to json format
 */
class WsdlToPostmanCollectionMapper {
  constructor(wsdlObject) {
    this.wsdlObject = wsdlObject;
    this.wsdlToPostmanCollectionBodyMapper = new WsdlToPostmanCollectionBodyMapper();
  }

  /**
   * Generates a PostmanCollection Object
   * @param {object} options options from the process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {string} collectionName optional collection name
   * @returns {object} A PostmanCollection object.
   */
  getPostmanCollection(options, xmlParser, collectionName = '') {
    let name = this.getCollectionName(collectionName),
      postmanCollectionDefinition = this.generateMappingObject(this.wsdlObject, options, name, xmlParser),
      collection = new Collection(postmanCollectionDefinition);
    return collection;
  }

  /**
   * Gets the collection name from the file if the input is not empty
   * from the target namespaces if the input is emtpy
   * and a default value if both are empty
   * @param {string} collectionName optional collection name
   * @returns {string} collection's name.
   */
  getCollectionName(collectionName = '') {
    if (!this.wsdlObject.targetNamespace) {
      return DEFAULT_COLLECTION_NAME;
    }
    let name = (collectionName) ? collectionName : this.wsdlObject.targetNamespace.url;
    return name ? name : DEFAULT_COLLECTION_NAME;
  }

  /**
   * Takes a json wsdl parsed object and generates a postman collection definition format.
   * @param {object} wsdlObject JSON parsed object from a wsdl document
   * @param {object} options options from the process
   * @param {string} name optional collection name
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {object} An object with postman collection definition format.
   */
  generateMappingObject(wsdlObject, options, name, xmlParser) {
    let urlVariablesData = this.getUrlVariablesData(wsdlObject.operationsArray),
      urlVariablesOnly = urlVariablesData.map((variableData) => {
        return {
          key: variableData.key,
          value: variableData.value
        };
      }),
      groupsInfo = this.groupOperations(wsdlObject.operationsArray, options),
      items = this.createItemsFromOperationsFolderStrategy(
        groupsInfo,
        urlVariablesData,
        wsdlObject.securityPolicyArray,
        xmlParser
      ),
      description = this.getCollectionDescription(wsdlObject),
      collectionDefinition = {};
    collectionDefinition = {
      info: {
        name: name,
        version: '1.0.0',
        description: description
      },
      item: items,
      variable: [...urlVariablesOnly]
    };

    return collectionDefinition;
  }

  /**
   * Gets the collection description from the wsdl documentation
   * @param {object} wsdlObject JSON parsed object from a wsdl document
   * @returns {string} the collection description in string representation
   */
  getCollectionDescription(wsdlObject) {
    // Diagnostics are reported in result.warnings, so the description holds only the WSDL's own documentation.
    return wsdlObject.documentation;
  }

  /**
   * Groups the operations according to the folder strategy
   * @param {array} operations An array of parsed WSDL operations in json format.
   * @param {array} options the options from the process
   * @returns {object} object with the properties isGrouped if has some
   * groups by folder and the groups
   * if no groups returns the original operations
   */
  groupOperations(operations, options) {
    let key = '',
      {
        folderStrategy
      } = options,
      defaultOption = FOLDER_OPTIONS.portEndpoint;
    if (!folderStrategy) {
      key = keyByOption[defaultOption];
    }
    else if (Object.values(FOLDER_OPTIONS).includes(folderStrategy)) {
      if (folderStrategy === FOLDER_OPTIONS.noFolders) {
        return {
          isGrouped: false,
          operations: operations
        };
      }
      key = keyByOption[folderStrategy];
    }
    else {
      throw new UserError(`Provided folderStrategy option is not supported. 
        Options are ${Object.values(FOLDER_OPTIONS).join(', ')}`);
    }
    return this.getGroupsFromKey(operations, key);
  }

  /**
   * Gets the group object from the operations by the key
   * @param {array} operations An array of parsed WSDL operations in json format.
   * @param {string} key the key to group operations by
   * @returns {object} object with the properties isGrouped if has some
   * groups by folder and the groups
   */
  getGroupsFromKey(operations, key) {
    const keyOf = (operation) => { return key === 'portKey' ? getPortKey(operation) : operation[key]; },
      allKeys = [...new Set(operations.map(keyOf))];
    let groups = [],
      messageKey = '',
      message = '';
    allKeys.forEach((valueKey) => {
      let operationsByKey = operations.filter((operation) => {
        return keyOf(operation) === valueKey;
      });
      if (valueKey === '') {
        messageKey = key === 'portKey' ? 'Port' : 'Service';
        valueKey = `Unnamed ${messageKey}`;
        message = `Could not get name for folder from ${messageKey}. Using default instead.`;
      }

      groups.push({
        groupName: valueKey,
        operations: operationsByKey,
        message: message
      });
    });
    return {
      isGrouped: true,
      groups: groups
    };
  }

  /**
   * Extract urls from operations array and returns an array of urls
   * @param {array} operations An array of parsed WSDL operations in json format.
   * @returns {array} An array of unique urls <string>
   */
  getUrlDataFromOperations(operations) {
    let urlsData = [],
      portNames = new Set();
    operations.forEach((operation) => {
      const portName = getPortKey(operation),
        { url } = operation;
      if (!portNames.has(portName)) {
        urlsData.push({
          portName,
          url
        });
      }
      portNames.add(portName);
    });
    return [...urlsData];
  }

  /**
   * Extract url variables from urls list
   * @param {array} urlDataList An array of urls with urlData
   * @returns {array} an array of variables with format {key: <string>, value: <string>}
   */
  getVariablesFromUrlDataList(urlDataList) {
    let variables = urlDataList.filter((urlData) => {
      if (urlData.url) {
        return urlData;
      }
    }).map((urlData) => {
      const {
        protocol,
        host
      } = getProtocolAndHost(urlData.url);
      return {
        key: `${urlData.portName}BaseUrl`,
        value: `${protocol}${host}`,
        urlData
      };
    });
    return variables;
  }

  /**
   * Returns the url variables of the operations: one per port base url, then the empty placeholders of the SOAP
   * bindings whose requests have no address, because no port references them or the definition has no service
   * @param {array} operations An array of parsed WSDL operations in json format.
   * @returns {array} the variables with format {key: <string>, value: <string>, urlData}
   */
  getUrlVariablesData(operations) {
    const placeholders = [...new Set(operations.filter((operation) => { return operation.urlPlaceholder; })
      .map((operation) => { return operation.urlPlaceholder; }))];
    return this.getVariablesFromUrlDataList(this.getUrlDataFromOperations(operations))
      .concat(placeholders.map((key) => { return { key, value: '', urlData: {} }; }));
  }

  /**
   * Substitutes a url value by a variable that corresponds with that value
   * @param {string} operation An operation object
   * @param {array} variablesData An array of all variables with urlData
   * @returns {string} a url with values, if any matches, replaced by variables
   */
  replaceVariableInUrl(operation, variablesData) {
    const portName = getPortKey(operation),
      { url } = operation;
    // The user fills in the address that the definition does not give (WSDL 1.1 sections 2.6, 2.7).
    if (!url && operation.urlPlaceholder) {
      return `{{${operation.urlPlaceholder}}}`;
    }
    let variableInUrl = variablesData.find((variable) => {
      const portNameMatch = variable.urlData.portName === portName;
      return portNameMatch;
    });
    if (variableInUrl) {
      return url.replace(variableInUrl.value, `{{${variableInUrl.key}}}`);
    }
  }

  /**
   * Generate an array with Items in postman definition format from an array of operations parsed from
   * a wsdl file determines if there is a folder strategy and implements
   * @param {array} groupsInfo the grouped operations information
   * @param {array} urlVariablesData An array with all variables with urlData from operations
   * @param {array} securityPolicyArray An array with all security policies
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {array} An array with all items generated in postman item definition format
   */
  createItemsFromOperationsFolderStrategy(groupsInfo, urlVariablesData, securityPolicyArray,
    xmlParser) {
    let items = [];
    if (!groupsInfo.isGrouped) {
      return this.createItemsFromOperations(groupsInfo.operations, urlVariablesData, securityPolicyArray,
        xmlParser);
    }
    else if (groupsInfo.isGrouped && groupsInfo.groups.length === 1) {
      return this.createItemsFromOperations(groupsInfo.groups[0].operations, urlVariablesData, securityPolicyArray,
        xmlParser);
    }
    groupsInfo.groups.forEach((group) => {
      let operationItems = this.createItemsFromOperations(group.operations, urlVariablesData, securityPolicyArray,
        xmlParser);
      items.push(new ItemGroup({
        name: group.groupName,
        item: operationItems,
        description: group.operations[0].serviceDescription
      }));
    });
    return items;
  }


  /**
   * Generate an array with Items in postman definition format from an array of operations parsed from
   * a wsdl file
   * @param {object} wsdlObject JSON parsed object from a wsdl document
   * @param {array} operation  WSDLOPeration in json format parsed from a wsdl document
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {array} An array with all items generated in postman item definition format
   */
  createSingleItemAndVariablesFromOperation(wsdlObject, operation, xmlParser) {
    let urlVariablesData = this.getUrlVariablesData(wsdlObject.operationsArray),
      urlVariablesOnly = urlVariablesData.map((variableData) => {
        return {
          key: variableData.key,
          value: variableData.value
        };
      }),
      postmanItem = this.createItemsFromOperations(operation, urlVariablesData, wsdlObject.securityPolicyArray,
        xmlParser)[0],
      resultItem = new Item({
        name: postmanItem.name,
        request: postmanItem.request,
        response: postmanItem.response
      }),
      suggestedEndpointJson = resultItem.toJSON(),
      result = {
        request: suggestedEndpointJson,
        variables: [...urlVariablesOnly]
      };
    return result;
  }

  /**
   * Generate an array with Items in postman definition format from an array of operations parsed from
   * a wsdl file
   * @param {array} operations An array of operations in json format parsed from a wsdl document
   * @param {array} urlVariablesData An array with all variables with urlData from operations
   * @param {array} securityPolicyArray An array with all security policies
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {array} An array with all items generated in postman item definition format
   */
  createItemsFromOperations(operations, urlVariablesData, securityPolicyArray, xmlParser) {
    let items = operations.map((operation) => {
      let requestBody = this.wsdlToPostmanCollectionBodyMapper
          .getBody(operation, getEnvelopeBodyElement(operation, true), securityPolicyArray, xmlParser,
            operation.header),
        postmanItem = {
          name: operation.name,
          request: {
            description: operation.description,
            url: this.replaceVariableInUrl(operation, urlVariablesData),
            method: operation.method,
            header: this.getReqHeaders(operation),
            body: requestBody
          },
          response: this.getResponses(operation, xmlParser, requestBody)
        };
      return postmanItem;
    });
    return items;
  }

  /**
   * Generates the responses also knwon as examples of an operation
   * if the operation has output and fault returns the corresponding array of
   * responses
   * @param {Operation} operation the WSDL Operation
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {object} requestBody the request body for this response
   * @returns {Array} the array of responses
   */
  getResponses(operation, xmlParser, requestBody) {
    let responses = [];
    if (operation.output) {
      if (Array.isArray(operation.output)) {
        let correctResponses = operation.output.map((currentOutput, index) => {
          return this.buildResponseObject(' response', 'OK', 200, operation, requestBody, index === 0 ?
            this.wsdlToPostmanCollectionBodyMapper.getResponseBody(operation, getEnvelopeBodyElement(operation, false),
              undefined, xmlParser, operation.outputHeader) :
            this.wsdlToPostmanCollectionBodyMapper.getResponseBody(operation, currentOutput, undefined, xmlParser));
        });
        responses = responses.concat(correctResponses);
      }
    }
    if (operation.fault) {
      let faultRequestBody = {
        mode: 'raw',
        raw: 'incorrect body message',
        options: {
          raw: {
            language: XML
          }
        }
      };
      if (Array.isArray(operation.fault)) {
        let incorrectResponses = operation.fault.map((currentFault, index) => {
          return this.buildResponseObject(` fault - ${currentFault.name}`, 'not OK', 500, operation,
            faultRequestBody, this.wsdlToPostmanCollectionBodyMapper.getResponseBody(operation,
              getFaultDetailElement(operation, index), undefined, xmlParser));
        });
        responses = responses.concat(incorrectResponses);
      }
      if (Array.isArray(operation.headerFaults)) {
        responses = responses.concat(operation.headerFaults.map((headerFault) => {
          return this.buildResponseObject(` header fault - ${getQNameLocal(String(headerFault.name))}`, 'not OK',
            500, operation, faultRequestBody,
            this.wsdlToPostmanCollectionBodyMapper.getHeaderFaultMessage(headerFault, operation.protocol, xmlParser));
        }));
      }
    }
    return responses;
  }

  /**
   * build a Postman collection response object
   * @param {string} sufixName the sufix that will be applied to the response name
   * @param {string} status the status operation
   * @param {Number} code the code operation
   * @param {Operation} operation the WSDL Operation
   * @param {string} requestBody the request body message in string rep
   * @param {string} responseBody the response body
   * @returns {Response} the Postman response object
   */
  buildResponseObject(sufixName, status, code, operation, requestBody, responseBody) {
    let response = new Response({
      name: operation.name + sufixName,
      status: status,
      code: code,
      header: this.getXMLHeader(operation),
      originalRequest: {
        url: operation.url,
        method: operation.method,
        header: this.getReqHeaders(operation),
        body: requestBody
      },
      body: responseBody
    });
    response._postman_previewlanguage = XML;
    return response;
  }

  /**
   * Returns the request headers
   * returns the object that represents a header for Postman
   * @param {Operation} operation the WSDL Operation
   * @returns {Object} the header object
   */
  getReqHeaders(operation) {
    let soapActionHeader = this.getSoapActionHeader(operation),
      xmlHeader = this.getXMLHeader(operation);

    if (soapActionHeader) {
      // SOAP 1.2 carries the action as the action parameter of application/soap+xml (RFC 3902); SOAPAction stays,
      // as validateTransaction matches requests by it.
      if (xmlHeader[0].value === SOAP12_CONTENT_TYPE) {
        // A quoted-string (RFC 7230 section 3.2.6) escapes backslash and double quote.
        xmlHeader[0].value += `; action="${String(operation.soapAction).replace(/["\\]/g, '\\$&')}"`;
      }
      xmlHeader.push(soapActionHeader);
      return xmlHeader;
    }
    return xmlHeader;
  }

  /**
   * Returns the defined xml header
   * returns the object that represents a header for Postman
   * whit the values for xml
   * @param {Operation} operation the WSDL Operation, whose SOAP version sets the media type
   * @returns {Object} the header object
   */
  getXMLHeader(operation) {
    let header = new Header({
      key: 'Content-Type',
      // SOAP 1.2 Part 2 section 7.1.4 media type; WSDL 1.1 SOAP 1.2 bindings keep the text/xml they always had.
      value: operation && operation.protocol === SOAP12_PROTOCOL &&
        (this.wsdlObject || {}).version === WSDL20_VERSION ? SOAP12_CONTENT_TYPE : XML_CONTENT_TYPE,
      type: 'text'
    });
    return [header];
  }

  /**
   * Returns the defined soapActionHeader
   * returns the object that represents a header for Postman
   * @param {Operation} operation the WSDL Operation
   * @returns {Object} the header object
   */
  getSoapActionHeader(operation) {
    if (operation.soapAction && operation.soapAction !== '') {
      let header = new Header({
        key: 'SOAPAction',
        value: operation.soapAction,
        type: 'text'
      });
      return header;
    }
  }
}
module.exports = {
  WsdlToPostmanCollectionMapper,
  DEFAULT_COLLECTION_NAME,
  getPortKey
};
