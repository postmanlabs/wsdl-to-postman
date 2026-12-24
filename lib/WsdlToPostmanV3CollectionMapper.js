const {
    WsdlToPostmanCollectionMapper
  } = require('./WsdlToPostmanCollectionMapper'),
  {
    WsdlToPostmanCollectionBodyMapper
  } = require('./WsdlToPostmanCollectionBodyMapper'),
  {
    SOAPBody
  } = require('./utils/SOAPBody'),
  {
    withDeterministicExamples
  } = require('./utils/knownTypes'),
  {
    ANONIMOUS
  } = require('./utils/SchemaBuilderXSD'),
  {
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL,
    ERROR_ELEMENT_IDENTIFIER
  } = require('./constants/processConstants'),
  {
    getQNameLocal
  } = require('./utils/XMLParsedUtils'),
  {
    HASH_PASSWORD_TAG,
    NO_PASSWORD_TAG
  } = require('./security/constants/SecurityConstants'),
  COLLECTION_KIND = 'collection',
  SOAP_REQUEST_KIND = 'soap-request',
  SOAP_EXAMPLE_KIND = 'soap-example',
  HTTP_REQUEST_KIND = 'http-request',
  HTTP_EXAMPLE_KIND = 'http-example',
  USERNAME_TOKEN_INPUT = 'UsernameTokenInput',
  TRANSPORT_BINDING_INPUT = 'TransportBindingInput',
  XML_CONTENT_TYPE = 'text/xml; charset=utf-8',
  SOAP12_CONTENT_TYPE = 'application/soap+xml; charset=utf-8',
  URL_ENCODED_CONTENT_TYPE = 'application/x-www-form-urlencoded',
  XML_DECLARATION = '<?xml version="1.0" encoding="utf-8"?>\n',
  SOAP_ENVELOPE_NAMESPACES = {
    [SOAP_PROTOCOL]: 'http://schemas.xmlsoap.org/soap/envelope/',
    [SOAP12_PROTOCOL]: 'http://www.w3.org/2003/05/soap-envelope'
  };

/**
 * Returns a copy of obj without the keys whose value is undefined, '' or an empty array or object
 * The v3 schemas reject some empty values, and syncV3Collection drops them, so a sync would report a change
 * @param {object} obj the object to compact
 * @returns {object} the compacted copy
 */
function compact(obj) {
  return Object.keys(obj).reduce((result, key) => {
    const value = obj[key],
      isEmptyObject = typeof value === 'object' && value !== null && !Array.isArray(value) &&
        Object.keys(value).length === 0;
    if (value === undefined || value === '' || isEmptyObject || (Array.isArray(value) && value.length === 0)) {
      return result;
    }
    result[key] = value;
    return result;
  }, {});
}

/**
 * Whether an operation is sent as a SOAP envelope
 * @param {Operation} operation the WSDL operation
 * @returns {boolean} true for SOAP 1.1 and 1.2 bindings
 */
function isSOAPOperation(operation) {
  return operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL;
}

/**
 * Maps a parsed WSDL object to a Postman v3 collection whose SOAP operations are soap-request items
 * @param {object} wsdlObject Contains parsed data from a xml document to json format
 */
class WsdlToPostmanV3CollectionMapper {
  constructor(wsdlObject) {
    this.wsdlObject = wsdlObject;
    // Grouping, naming and url variables are shared with the v2.1 output so both formats agree.
    this.v2Mapper = new WsdlToPostmanCollectionMapper(wsdlObject);
    this.bodyMapper = new WsdlToPostmanCollectionBodyMapper();
  }

  /**
   * Generates the v3 collection definition
   * @param {object} options options from the process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {string} collectionName optional collection name
   * @returns {object} the collection definition with format {collection: <v3 collection>}
   */
  getCollection(options, xmlParser, collectionName = '') {
    return withDeterministicExamples(() => {
      const wsdlObject = this.wsdlObject,
        urlVariablesData = this.v2Mapper.getVariablesFromUrlDataList(
          this.v2Mapper.getUrlDataFromOperations(wsdlObject.operationsArray)
        ),
        groupsInfo = this.v2Mapper.groupOperations(wsdlObject.operationsArray, options),
        security = this.splitSecurityPolicy(wsdlObject.securityPolicyArray),
        context = { urlVariablesData, security, xmlParser },
        collection = compact({
          $kind: COLLECTION_KIND,
          name: this.v2Mapper.getCollectionName(collectionName),
          description: this.v2Mapper.getCollectionDescription(wsdlObject).trim(),
          variables: urlVariablesData.map((variableData) => {
            return { key: variableData.key, value: variableData.value };
          }),
          items: this.createItems(groupsInfo, context)
        });

      // items is required by consumers even when the definition has no operations.
      collection.items = collection.items || [];
      return { collection };
    });
  }

  /**
   * Builds the folders or requests following the folder strategy of the v2.1 output
   * @param {object} groupsInfo the grouped operations information
   * @param {object} context shared conversion data
   * @returns {Array} v3 folders or requests
   */
  createItems(groupsInfo, context) {
    if (!groupsInfo.isGrouped) {
      return groupsInfo.operations.map((operation) => { return this.createRequest(operation, context); });
    }
    if (groupsInfo.groups.length === 1) {
      return groupsInfo.groups[0].operations.map((operation) => { return this.createRequest(operation, context); });
    }
    return groupsInfo.groups.map((group) => {
      return compact({
        $kind: COLLECTION_KIND,
        name: group.groupName,
        description: group.operations[0].serviceDescription,
        items: group.operations.map((operation) => { return this.createRequest(operation, context); })
      });
    });
  }

  /**
   * Builds the v3 request for an operation
   * @param {Operation} operation the WSDL operation
   * @param {object} context shared conversion data
   * @returns {object} a soap-request, or an http-request for HTTP bindings
   */
  createRequest(operation, context) {
    this.reportUnresolvedElements(operation);
    return isSOAPOperation(operation) ?
      this.createSOAPRequest(operation, context) :
      this.createHTTPRequest(operation, context);
  }

  /**
   * Logs an ELEMENT_NOT_FOUND warning for every placeholder in the messages of an operation
   * A part root that is itself missing is left out: it is reported against its message part.
   * @param {Operation} operation the WSDL operation
   * @returns {undefined} nothing
   */
  reportUnresolvedElements(operation) {
    const log = this.wsdlObject.log,
      // Element graphs can be recursive.
      visited = new Set(),
      visit = (element, part, isPartRoot) => {
        if (!element || typeof element !== 'object' || visited.has(element)) {
          return;
        }
        visited.add(element);
        if (element.type === ERROR_ELEMENT_IDENTIFIER && (!isPartRoot || element.isElement)) {
          const isAttribute = String(element.name).startsWith('@'),
            kind = isAttribute ? 'attribute' : 'element',
            name = getQNameLocal(String(element.name).replace(/^@/, '')),
            message = `The ${kind} ${name} in the ${part} of operation ${operation.name} could not be resolved ` +
              `from the schema (${element.missingReference || name}), so the generated XML contains a placeholder.`;
          log.logWarning('ELEMENT_NOT_FOUND', message,
            { operation: operation.name, binding: operation.bindingName, part, [kind]: name });
        }
        (Array.isArray(element.children) ? element.children : []).forEach((child) => { visit(child, part, false); });
      };
    ['input', 'output', 'fault', 'header'].forEach((part) => {
      (Array.isArray(operation[part]) ? operation[part] : [operation[part]]).forEach((element) => {
        visit(element, part, true);
      });
    });
  }

  /**
   * Separates a UsernameToken policy, which becomes ws-security auth, from what stays in the envelope
   * The runtime writes the wsse:Security header for ws-security auth, so keeping the token in the
   * envelope would send it twice.
   * @param {object} securityPolicyArray the security assertions of the definition
   * @returns {object} {envelopePolicy, usernameToken, includeTimestamp}
   */
  splitSecurityPolicy(securityPolicyArray) {
    let usernameToken,
      includeTimestamp = false;
    if (!securityPolicyArray || typeof securityPolicyArray !== 'object') {
      return { envelopePolicy: securityPolicyArray, usernameToken, includeTimestamp };
    }
    Object.values(securityPolicyArray).forEach((assertions) => {
      (assertions || []).forEach((assertion) => {
        if (assertion.constructor_name === USERNAME_TOKEN_INPUT && !usernameToken) {
          usernameToken = assertion;
        }
        if (assertion.constructor_name === TRANSPORT_BINDING_INPUT && assertion.includeTimestamp) {
          includeTimestamp = true;
        }
      });
    });
    if (!usernameToken) {
      return { envelopePolicy: securityPolicyArray, usernameToken, includeTimestamp: false };
    }

    const envelopePolicy = {};
    Object.keys(securityPolicyArray).forEach((key) => {
      // A transport binding only adds the wsu:Timestamp header, which addTimestamp now covers.
      const remaining = (securityPolicyArray[key] || []).filter((assertion) => {
        return assertion.constructor_name !== USERNAME_TOKEN_INPUT &&
          assertion.constructor_name !== TRANSPORT_BINDING_INPUT;
      });
      if (remaining.length > 0) {
        envelopePolicy[key] = remaining;
      }
    });
    return {
      envelopePolicy: Object.keys(envelopePolicy).length > 0 ? envelopePolicy : [],
      usernameToken,
      includeTimestamp
    };
  }

  /**
   * Builds ws-security auth from a UsernameToken policy; credentials are left for the user to fill in
   * @param {object} security the split security information
   * @returns {object|undefined} the v3 auth
   */
  getWSSecurityAuth(security) {
    if (!security.usernameToken) {
      return undefined;
    }
    const passwordType = security.usernameToken.passwordType,
      sendsPassword = passwordType !== NO_PASSWORD_TAG;
    return {
      type: 'ws-security',
      credentials: [
        { key: 'username', value: '' },
        { key: 'password', value: '' },
        { key: 'passwordType', value: passwordType === HASH_PASSWORD_TAG ? 'PasswordDigest' : 'PasswordText' },
        { key: 'addNonce', value: sendsPassword },
        { key: 'addCreated', value: sendsPassword },
        { key: 'addTimestamp', value: security.includeTimestamp }
      ]
    };
  }

  /**
   * Returns the request url with the port base url replaced by its collection variable
   * @param {Operation} operation the WSDL operation
   * @param {Array} urlVariablesData url variables with urlData
   * @returns {string} the url
   */
  getURL(operation, urlVariablesData) {
    return this.v2Mapper.replaceVariableInUrl(operation, urlVariablesData) || operation.url;
  }

  /**
   * Builds the attachment rows for a mime:multipartRelated input; the user picks each file
   * @param {Operation} operation the WSDL operation
   * @returns {Array} v3 SOAP attachments
   */
  getAttachments(operation) {
    return (operation.attachmentParts || []).map((attachmentPart) => {
      // A wildcard such as image/* is not a sendable type; the runtime infers it from the file instead.
      return compact({
        cid: attachmentPart.part,
        contentType: attachmentPart.contentType && !attachmentPart.contentType.includes('*') ?
          attachmentPart.contentType : undefined
      });
    });
  }

  /**
   * Returns the element the envelope body is built from, without the parts sent as attachments
   * A message with several parts is wrapped in an element named after the message, and the attachment
   * parts travel outside the envelope, so once they are removed a single remaining part is the body itself.
   * @param {Operation} operation the WSDL operation
   * @returns {Element} the root element of the envelope body
   */
  getEnvelopeRootElement(operation) {
    const root = operation.input[0],
      attachmentPartNames = new Set((operation.attachmentParts || []).map((attachmentPart) => {
        return attachmentPart.part;
      })),
      isMessageWrapper = root && root.type === ANONIMOUS && Array.isArray(root.children),
      bodyParts = isMessageWrapper ?
        root.children.filter((child) => { return !attachmentPartNames.has(child.name); }) :
        [];
    if (!isMessageWrapper || attachmentPartNames.size === 0) {
      return root;
    }
    return bodyParts.length === 1 ? bodyParts[0] : { ...root, children: bodyParts };
  }

  /**
   * Builds a soap-request for a SOAP 1.1 or 1.2 operation
   * @param {Operation} operation the WSDL operation
   * @param {object} context shared conversion data
   * @returns {object} the v3 soap-request
   */
  createSOAPRequest(operation, context) {
    const { urlVariablesData, security, xmlParser } = context,
      soapVersion = operation.protocol === SOAP12_PROTOCOL ? '1.2' : '1.1',
      attachments = this.getAttachments(operation),
      content = this.bodyMapper.getSOAPBodyMessage(this.getEnvelopeRootElement(operation), security.envelopePolicy,
        operation.protocol, xmlParser, operation.header),
      url = this.getURL(operation, urlVariablesData),
      // SOAPAction and Content-Type are left out on purpose: the runtime derives them from action and soapVersion.
      requestFields = compact({
        url,
        action: operation.soapAction,
        body: compact({ content, attachments })
      });
    let attachmentMode;
    if (attachments.length > 0) {
      attachmentMode = 'swa';
    }
    else if (operation.usesMTOM) {
      attachmentMode = 'mtom';
    }

    return compact({
      $kind: SOAP_REQUEST_KIND,
      name: operation.name,
      description: operation.description,
      ...requestFields,
      auth: this.getWSSecurityAuth(security),
      settings: compact({ soapVersion, attachmentMode }),
      examples: this.getSOAPExamples(operation, requestFields, xmlParser)
    });
  }

  /**
   * Builds one example per output and per fault of a SOAP operation
   * @param {Operation} operation the WSDL operation
   * @param {object} requestFields url, action and body of the request
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {Array} v3 soap-examples
   */
  getSOAPExamples(operation, requestFields, xmlParser) {
    const contentType = operation.protocol === SOAP12_PROTOCOL ? SOAP12_CONTENT_TYPE : XML_CONTENT_TYPE,
      buildExample = (name, statusCode, statusText, content) => {
        return {
          $kind: SOAP_EXAMPLE_KIND,
          name,
          request: structuredClone(requestFields),
          response: compact({
            statusCode,
            statusText,
            headers: [{ key: 'Content-Type', value: contentType }],
            body: content ? { content } : undefined
          })
        };
      },
      outputs = Array.isArray(operation.output) ? operation.output : [],
      faults = Array.isArray(operation.fault) ? operation.fault : [];

    return [
      ...outputs.map((output) => {
        return buildExample(`${operation.name} response`, 200, 'OK',
          this.bodyMapper.getResponseBody(operation, output, undefined, xmlParser));
      }),
      ...faults.map((fault) => {
        return buildExample(`${operation.name} fault - ${fault.name}`, 500, 'Internal Server Error',
          this.getFaultEnvelope(operation.protocol, fault, xmlParser));
      })
    ];
  }

  /**
   * Builds a fault response envelope with the WSDL fault element as its detail
   * @param {string} protocol soap or soap12
   * @param {Element} faultElement the fault element from the WSDL
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {string} the fault envelope
   */
  getFaultEnvelope(protocol, faultElement, xmlParser) {
    const attribute = xmlParser.attributePlaceHolder,
      detail = new SOAPBody(xmlParser).create(faultElement),
      reason = `${faultElement.name} fault`,
      fault = protocol === SOAP12_PROTOCOL ?
        {
          [`${protocol}:Code`]: { [`${protocol}:Value`]: `${protocol}:Receiver` },
          [`${protocol}:Reason`]: { [`${protocol}:Text`]: { [`${attribute}xml:lang`]: 'en', '#text': reason } },
          [`${protocol}:Detail`]: detail
        } :
        {
          faultcode: `${protocol}:Server`,
          faultstring: reason,
          detail
        },
      envelope = {
        [`${protocol}:Envelope`]: {
          [`${attribute}xmlns:${protocol}`]: SOAP_ENVELOPE_NAMESPACES[protocol],
          [`${protocol}:Body`]: { [`${protocol}:Fault`]: fault }
        }
      };
    return XML_DECLARATION + xmlParser.parseObjectToXML(envelope);
  }

  /**
   * Builds the v3 http-request body for an HTTP binding operation
   * @param {Operation} operation the WSDL operation
   * @param {object} context shared conversion data
   * @returns {object|undefined} the v3 body
   */
  getHTTPBody(operation, context) {
    const body = this.bodyMapper.getBody(operation, operation.input[0], context.security.envelopePolicy,
      context.xmlParser, operation.header);
    if (!body) {
      return undefined;
    }
    if (body.mode === 'urlencoded') {
      return {
        type: 'urlencoded',
        content: body.urlencoded.map((param) => {
          return { key: param.key, value: String(param.value) };
        })
      };
    }
    return { type: 'xml', content: body.raw };
  }

  /**
   * Builds an http-request for an operation bound to plain HTTP
   * @param {Operation} operation the WSDL operation
   * @param {object} context shared conversion data
   * @returns {object} the v3 http-request
   */
  createHTTPRequest(operation, context) {
    const body = this.getHTTPBody(operation, context),
      requestFields = compact({
        method: operation.method,
        url: this.getURL(operation, context.urlVariablesData),
        headers: body ? [{
          key: 'Content-Type',
          value: body.type === 'urlencoded' ? URL_ENCODED_CONTENT_TYPE : XML_CONTENT_TYPE
        }] : undefined,
        body
      }),
      outputs = Array.isArray(operation.output) ? operation.output : [];

    return compact({
      $kind: HTTP_REQUEST_KIND,
      name: operation.name,
      description: operation.description,
      ...requestFields,
      examples: outputs.map((output) => {
        return {
          $kind: HTTP_EXAMPLE_KIND,
          name: `${operation.name} response`,
          request: structuredClone(requestFields),
          response: {
            statusCode: 200,
            statusText: 'OK',
            headers: [{ key: 'Content-Type', value: XML_CONTENT_TYPE }],
            body: {
              type: 'xml',
              content: this.bodyMapper.getResponseBody(operation, output, undefined, context.xmlParser) || ''
            }
          }
        };
      })
    });
  }
}

module.exports = {
  WsdlToPostmanV3CollectionMapper
};
