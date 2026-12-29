const
  _ = require('lodash'),
  {
    getHttpVerb,
    POST_METHOD
  } = require('../lib/utils/httpUtils'),
  WsdlError = require('./WsdlError'),
  UserError = require('./UserError'),
  WSDL_ROOT = 'definitions',
  PORT_TYPE_TAG = 'portType',
  OPERATION_TAG = 'operation',
  BINDING_TAG = 'binding',
  PORT_TAG = 'port',
  ADDRESS_TAG = 'address',
  NAME_TAG = 'name',
  LOCATION_TAG = 'location',
  DOCUMENTATION_TAG = 'documentation',
  MESSAGE_TAG = 'message',
  PART_TAG = 'part',
  WSDL_NS_URL = 'http://schemas.xmlsoap.org/wsdl/',
  SOAP_NS_URL = 'http://schemas.xmlsoap.org/wsdl/soap/',
  SOAP_NS_KEY = 'xmlns:soap',
  HTTP_NS_URL = 'http://schemas.xmlsoap.org/wsdl/http/',
  HTTP_NS_KEY = 'xmlns:http',
  SOAP_12_NS_URL = 'http://schemas.xmlsoap.org/wsdl/soap12/',
  SCHEMA_NS_URL = 'http://www.w3.org/2001/XMLSchema',
  SOAP_TRANSPORT_URL = 'http://schemas.xmlsoap.org/soap/http',
  TNS_NS_KEY = 'xmlns:tns',
  XMLNS_ATTRIBUTE = 'xmlns',
  ATTRIBUTE_NAME = 'name',
  ATTRIBUTE_STYLE = 'style',
  ATTRIBUTE_VERB = 'verb',
  ATTRIBUTE_MESSAGE = 'message',
  ATTRIBUTE_ELEMENT = 'element',
  TARGETNAMESPACE_KEY = 'targetNamespace',
  ATTRIBUTE_LOCATION = 'location',
  ATTRIBUTE_TYPE = 'type',
  ATTRIBUTE_TRANSPORT = 'transport',
  ATTRIBUTE_PART = 'part',
  XML_POLICY = 'http://schemas.xmlsoap.org/ws/2004/09/policy',
  INPUT_TAG = 'input',
  HEADER_TAG = 'header',
  HEADER_FAULT_TAG = 'headerfault',
  OUTPUT_TAG = 'output',
  FAULT_TAG = 'fault',
  MIME_CONTENT_TAG = 'mime:content',
  MIME_XML_TAG = 'mime:mimeXml',
  URL_ENCODED_TAG = 'http:urlEncoded',
  ATTRIBUTE_SOAP_ACTION = 'soapAction',
  ATTRIBUTE_METHOD = 'method',
  ATTRIBUTE_NAMESPACE = 'namespace',
  {
    getArrayFrom
  } = require('./utils/objectUtils'),
  {
    getPrincipalPrefix,
    getNodeByName,
    getAttributeByName,
    THIS_NS_PREFIX,
    getDocumentationStringFromNode,
    excludeSeparatorFromName,
    SERVICE_TAG,
    IMPORT_TAG
  } = require('./WsdlParserCommon'),
  {
    getQNamePrefixFilter,
    getQNamePrefix,
    getQNameLocal,
    XML_NAMESPACE_SEPARATOR
  } = require('./utils/XMLParsedUtils'),
  {
    DOC_HAS_NO_SERVICE_MESSAGE,
    DOC_HAS_NO_SERVICE_PORT_MESSAGE_1,
    DOC_HAS_NO_SERVICE_PORT_MESSAGE_2
  } = require('./constants/messageConstants'),
  {
    HTTP_PROTOCOL,
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL,
    MIME_TYPE_CONTENT,
    MIME_TYPE_XML,
    URL_ENCODED_GET,
    EMPTY_ELEMENT_BY_DEFAULT
  } = require('./constants/processConstants'),
  {
    createErrorElement, createMissingRootElement, createEmptyElement, getQNameNamespace, generatePrefixedElementName
  } = require('./utils/WSDLElementUtils'),
  {
    URLWithParamsHelper
  } = require('./utils/URLWithParamsHelper'),
  { BindingExtraInformation } = require('./WSDLObject'),
  {
    ANONIMOUS,
    getMessageOfElement,
    getMissingComponentPredicate,
    reportUnresolvedParts
  } = require('./utils/SchemaBuilderXSD'),
  { getMimeBodyHeaders, getHeaderBlockElement } = require('./utils/soapBindingMessage'),
  { getChildrenByLocalName } = require('./utils/bindingAttachments'),
  {
    findComponentByQName,
    getComponentNamespace,
    getPortTypeOfOperation,
    formatNamespaces
  } = require('./utils/componentNamespaces'),
  QNAME_NAMESPACE_MISMATCH = 'QNAME_NAMESPACE_MISMATCH',
  MESSAGE_NOT_FOUND = 'MESSAGE_NOT_FOUND',
  PART_ELEMENT_NOT_FOUND = 'PART_ELEMENT_NOT_FOUND',
  PART_NOT_FOUND = 'PART_NOT_FOUND';

class WsdlInformationService11 {
  constructor() {
    this.version = '1.1';
    this.InputTagName = INPUT_TAG;
    this.HeaderTagName = HEADER_TAG;
    this.NameTag = NAME_TAG;
    this.OutputTagName = OUTPUT_TAG;
    this.FaultTagName = FAULT_TAG;
    this.SOAPNamesapceURL = SOAP_NS_URL;
    this.SOAP12NamesapceURL = SOAP_12_NS_URL;
    this.SOAPNamespaceKey = SOAP_NS_KEY;
    this.SchemaNamespaceURL = SCHEMA_NS_URL;
    this.RootTagName = WSDL_ROOT;
    this.WSDLNamespaceURL = WSDL_NS_URL;
    this.HTTPNamespaceURL = HTTP_NS_URL;
    this.HTTPNamespaceKey = HTTP_NS_KEY;
    this.THISNamespaceKey = TNS_NS_KEY;
    this.TargetNamespaceKey = TARGETNAMESPACE_KEY;
    this.XMLPolicyURL = XML_POLICY;
    this.AbstractInterfaceTag = PORT_TYPE_TAG;
    this.ConcreteInterfaceTag = BINDING_TAG;
    this.ConcreteServiceTag = SERVICE_TAG;
  }

  /**
   * gets the binding operation name from the binding object
  * @param {object} bindingOperation the WSDL Binding operation
   * @returns {string} the fault tag name
   */
  getBindingOperationName(bindingOperation) {
    return getAttributeByName(bindingOperation, ATTRIBUTE_NAME);
  }

  /**
  * gets the port type name corresponding to the sent binding
  * found by the tag type
  * @param {string} binding the binding object from wsdl
  * @param {object} tnsNamespace tns namespace object
  * @returns {string} the porttype name
  */
  getAbstractDefinitionName(binding, tnsNamespace) {
    let tnsNamespacePrefix = (tnsNamespace && typeof tnsNamespace.key === 'string') ? tnsNamespace.key + ':' :
        THIS_NS_PREFIX,
      attribute = getAttributeByName(binding, ATTRIBUTE_TYPE);

    if (typeof attribute === 'string') {
      // Only a leading prefix is stripped: an unanchored replace turns e.g. "tns:PT" into "tPT" for prefix "ns".
      return attribute.startsWith(tnsNamespacePrefix) ? attribute.slice(tnsNamespacePrefix.length) : attribute;
    }
    return '';
  }

  getOperationxPathInfo(bindingName, operationName, wsdlNamespaceUrl) {
    return {
      xpath: `//${WSDL_ROOT}//${BINDING_TAG}[@${ATTRIBUTE_NAME}="${bindingName}"]` +
        `//${OPERATION_TAG}[@${ATTRIBUTE_NAME}="${operationName}"]`,
      wsdlNamespaceUrl: wsdlNamespaceUrl
    };
  }

  /**
   * Gets the service url
   * if the service port is not defined return empty string
   * @param {object} servicePort the service port element tag information
   * @param {object} bindingOperation the binding operation element tag information
   * @param {object} bindingTagInfo the binding information for the binding
   * @param {function} decodeFunction a function to decode the url
   * @param {object} mimeContentInput input information binding details
   * @param {object} elementInput the schema input of the service
   * @returns {string} the service url
   */
  getServiceURL(servicePort, bindingOperation, bindingTagInfo, decodeFunction, mimeContentInput,
    elementInput) {
    if (!servicePort) {
      return '';
    }
    let url,
      serviceLocation = this.getLocationFromBindingOperation(bindingOperation, bindingTagInfo);
    serviceLocation = serviceLocation ? serviceLocation : '';
    url = this.getPortAddress(servicePort) + serviceLocation;

    // An unresolved portType (operation) leaves no input, so the request keeps the URL without parameters.
    if (mimeContentInput && mimeContentInput.mimeType === URL_ENCODED_GET && elementInput) {
      const helper = new URLWithParamsHelper(),
        parametersURL = helper.convertInputToURLParams(elementInput);
      url += '?' + parametersURL;
    }

    return decodeFunction(url);
  }

  /**
   * Returns the address of a port, the location of its soap:address, soap12:address or http:address
   * @param {object} servicePort the service->port element tag information
   * @returns {string} the address as written, undefined when the port has none
   */
  getPortAddress(servicePort) {
    const addressKey = Object.keys(servicePort || {}).find((key) => { return key.includes(ADDRESS_TAG); });
    return addressKey ? getAttributeByName(servicePort[addressKey] || {}, LOCATION_TAG) : undefined;
  }

  /**
   * Gets the name of the service if is not defined
   * return empty string
   * @param {*} service the service element tag information
   * @returns {string} the service name
   */
  getServiceName(service) {
    return service ? getAttributeByName(service, NAME_TAG) : '';
  }

  /**
   * Gets the name of the service port if is not defined
   * return empty string
   * @param {*} servicePort the service->port element tag information
   * @returns {string} the service port name
   */
  getPortName(servicePort) {
    return servicePort ? getAttributeByName(servicePort, NAME_TAG) : '';
  }

  /**
   * gets the documentation information from the porttypeoperation
   * @param {object} portTypeOperation port type operation object
   * @param {*} principalPrefix the prefix for the wsdl
   * @returns {string} the documentation
   */
  getOperationDocumentation(portTypeOperation, principalPrefix) {
    try {
      let documentation = getNodeByName(portTypeOperation, principalPrefix, DOCUMENTATION_TAG);
      return documentation ? getDocumentationStringFromNode(documentation) : '';
    }
    catch (error) {
      return '';
    }
  }

  /**
   * finds the element from the port type operation object
   * @param {object} parsedXml the content file in javascript object representation
   * @param {object} portTypeOperation por type operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} tag the tag for search of could be input output fault
   * @param {object} tnsNamespace tns namespace object
   * @param {string} portTypeName not read: the WSDL 2.0 service takes the interface name here
   * @param {object} bindingContext { log, loadedImports }: the log that reports a message reference resolved in
   *  another namespace, and the wsdl:import elements that were merged into parsedXml ({ namespace, location })
   * @returns {object} the WSDLObject
   */
  getElementFromPortTypeInterfaceOperation(parsedXml, portTypeOperation, elementsFromWSDL, principalPrefix, tag,
    tnsNamespace, portTypeName, bindingContext = {}) {
    let information = getNodeByName(portTypeOperation, principalPrefix, tag),
      messageName, elementName,
      elementsArray = [];
    // An element without attributes is parsed as ''.
    if (information !== undefined && information !== null) {
      const portType = getPortTypeOfOperation(getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
          portTypeOperation),
        portTypeLocalName = getAttributeByName(portType || {}, NAME_TAG),
        operationName = getAttributeByName(portTypeOperation, NAME_TAG);
      if (!Array.isArray(information)) {
        information = [information];
      }
      information.forEach((informationTag) => {
        const referrerNodes = [informationTag, portTypeOperation, portType],
          faultName = tag === FAULT_TAG ? getAttributeByName(informationTag, NAME_TAG) : undefined,
          referrer = {
            log: bindingContext.log,
            loadedImports: bindingContext.loadedImports,
            description: `The ${tag}` + (faultName === undefined ? '' : ` "${faultName}"`) +
              ` of operation "${operationName}" in portType "${portTypeLocalName}"`,
            details: { portType: portTypeLocalName, operation: operationName }
          };
        let foundElement,
          messageFound;
        messageName = getAttributeByName(informationTag, ATTRIBUTE_MESSAGE);
        this.warnMessageNamespaceMismatch(parsedXml, principalPrefix, messageName, referrerNodes, referrer);
        messageFound = this.warnMissingMessage(parsedXml, principalPrefix, messageName, referrerNodes, referrer);
        // Without a message attribute there is nothing to name, so nothing is written for it.
        if (messageName === undefined || messageName === '') {
          return;
        }
        elementName = this.getMessageElementNameByMessageName(parsedXml, principalPrefix, messageName, tnsNamespace,
          referrerNodes);
        if (elementName === EMPTY_ELEMENT_BY_DEFAULT) {
          elementsArray.push(createEmptyElement(elementName));
          return;
        }
        elementName = excludeSeparatorFromName(elementName);
        foundElement = this.findPartElement(parsedXml, principalPrefix, messageName, elementName, elementsFromWSDL,
          referrerNodes);

        if (foundElement === undefined) {
          if (messageFound) {
            this.warnMissingPartElement(parsedXml, principalPrefix, messageName, referrerNodes, bindingContext.log,
              `The ${tag} message "${messageName}" of operation "${operationName}"`, { operation: operationName });
          }
          elementsArray.push(this.createMissingMessageElement(parsedXml, principalPrefix, messageName, elementName,
            referrerNodes));
        }
        else {
          elementsArray.push(foundElement);
        }
      });
      return elementsArray;
    }
    return [];
  }

  /**
   * Returns the header blocks the soap:header elements of a binding operation input or output describe
   * @param {object} parsedXml the content file in javascript object representation
   * @param {object} bindingOperation binding operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} protocolPrefix the binding information for the binding
   * @param {string} inputTag the input or output tag
   * @param {string} headerTag the tag for search of header
   * @param {object} tnsNamespace tns namespace object
   * @param {object} bindingContext { binding, log, loadedImports }: the binding the operation belongs to, the log
   *  that reports a message reference resolved in another namespace, and the wsdl:import elements that were merged
   *  into parsedXml ({ namespace, location })
   * @returns {Array} the header block elements, in document order
   */
  getElementFromBindingOperation(parsedXml, bindingOperation, elementsFromWSDL, principalPrefix, protocolPrefix,
    inputTag, headerTag, tnsNamespace, bindingContext = {}) {
    const inputInformation = getNodeByName(bindingOperation, principalPrefix, inputTag);
    return this.getSoapHeaders(inputInformation, protocolPrefix, headerTag).map((header) => {
      return this.getHeaderElement(parsedXml, principalPrefix, header, elementsFromWSDL, tnsNamespace,
        [header, inputInformation, bindingOperation, bindingContext.binding],
        this.getHeaderReferrer(bindingContext, bindingOperation,
          `${this.getWrittenTag(inputInformation, header, protocolPrefix + headerTag)} of the ${inputTag}`));
    }).filter((element) => { return element !== undefined; });
  }

  /**
   * Returns the tag a child node is written with in its parent, e.g. soap12:header
   * @param {object} parent the parsed parent node
   * @param {object} child the parsed child node
   * @param {string} fallback the tag when the child is not a direct child, e.g. a soap:header inside a mime:part
   * @returns {string} the tag as written
   */
  getWrittenTag(parent, child, fallback) {
    return Object.keys(parent && typeof parent === 'object' ? parent : {}).find((key) => {
      return [].concat(parent[key]).includes(child);
    }) || fallback;
  }

  /**
   * Describes the binding operation input or output whose soap:header or soap:headerfault references a message
   * @param {object} bindingContext { binding, log, loadedImports }
   * @param {object} bindingOperation the parsed binding operation
   * @param {string} location where in the operation the reference is, e.g. 'soap12:header of the input'
   * @returns {object} { log, loadedImports, description, details } for warnMessageNamespaceMismatch
   */
  getHeaderReferrer(bindingContext, bindingOperation, location) {
    const bindingName = getAttributeByName(bindingContext.binding || {}, NAME_TAG),
      operationName = getAttributeByName(bindingOperation, NAME_TAG);
    return {
      log: bindingContext.log,
      loadedImports: bindingContext.loadedImports,
      description: `The ${location} of operation "${operationName}" in binding "${bindingName}"`,
      details: { binding: bindingName, operation: operationName }
    };
  }

  /**
   * Returns the elements of the soap:headerfault blocks of the soap:header blocks of a binding operation's input and
   * output (WSDL 1.1 section 3.7), in document order, each element written once
   * @param {object} parsedXml the content file in javascript object representation
   * @param {object} bindingOperation the parsed binding operation
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} protocolPrefix the prefix of the binding's protocol namespace, with its separator
   * @param {object} tnsNamespace tns namespace object
   * @param {object} bindingContext { binding, log, loadedImports }, see getElementFromBindingOperation
   * @returns {Array} the header fault elements
   */
  getHeaderFaultsFromBindingOperation(parsedXml, bindingOperation, elementsFromWSDL, principalPrefix, protocolPrefix,
    tnsNamespace, bindingContext = {}) {
    const declared = new Set();
    return [INPUT_TAG, OUTPUT_TAG].reduce((headerFaults, tag) => {
      const message = getNodeByName(bindingOperation, principalPrefix, tag);
      this.getSoapHeaders(message, protocolPrefix, HEADER_TAG).forEach((header) => {
        getChildrenByLocalName(header, HEADER_FAULT_TAG).forEach((headerFault) => {
          const element = this.getHeaderElement(parsedXml, principalPrefix, headerFault, elementsFromWSDL,
              tnsNamespace, [headerFault, header, message, bindingOperation, bindingContext.binding],
              this.getHeaderReferrer(bindingContext, bindingOperation,
                `${this.getWrittenTag(header, headerFault, HEADER_FAULT_TAG)} of the ${tag}`)),
            // Header faults written alike, from one message part or not, are one fault of the operation.
            key = element === undefined ? undefined : JSON.stringify([
              typeof element.namespace === 'string' ? element.namespace : '',
              getQNameLocal(generatePrefixedElementName(element).replace(/^@/, ''))]);
          if (element !== undefined && !declared.has(key)) {
            declared.add(key);
            headerFaults.push(element);
          }
        });
      });
      return headerFaults;
    }, []);
  }

  /**
   * Returns the soap:header nodes of a binding operation input or output
   * @param {object} message the parsed binding operation input or output
   * @param {string} protocolPrefix the prefix of the binding's protocol namespace, with its separator
   * @param {string} headerTag the tag for search of header
   * @returns {Array} the soap:header nodes
   */
  getSoapHeaders(message, protocolPrefix, headerTag) {
    // A mime:multipartRelated message writes its soap:header next to its soap:body (WSDL 1.1 section 5.4).
    return (getArrayFrom(getNodeByName(message, protocolPrefix, headerTag)) || []).concat(getMimeBodyHeaders(message));
  }

  /**
   * Returns the header block a soap:header or soap:headerfault describes: the element of the message part it names
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {object} header the parsed soap:header or soap:headerfault node
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {object} tnsNamespace tns namespace object
   * @param {Array} referrerNodes the header node and the nodes around it, innermost first
   * @param {object} referrer { log, loadedImports, description, details } of the reference, see
   *  warnMessageNamespaceMismatch
   * @returns {object} the header block, a placeholder when the message or part cannot be resolved, undefined when
   *  the header names no message, or no part of a message that has none
   */
  getHeaderElement(parsedXml, principalPrefix, header, elementsFromWSDL, tnsNamespace, referrerNodes, referrer = {}) {
    const messageName = getAttributeByName(header, ATTRIBUTE_MESSAGE),
      partName = getAttributeByName(header, ATTRIBUTE_PART),
      { log, description, details = {} } = referrer;
    let elementName,
      foundElement,
      messageFound;
    this.warnMessageNamespaceMismatch(parsedXml, principalPrefix, messageName, referrerNodes, referrer);
    messageFound = this.warnMissingMessage(parsedXml, principalPrefix, messageName, referrerNodes, referrer);
    if (messageName === undefined || messageName === '') {
      return undefined;
    }
    if (partName !== undefined && messageFound &&
      !this.getMessagePart(parsedXml, principalPrefix, messageName, partName, referrerNodes)) {
      this.warnMissingHeaderPart(parsedXml, principalPrefix, messageName, partName, referrerNodes, referrer);
      return createMissingRootElement(String(partName), []);
    }
    elementName = this.getMessageElementNameByMessageName(parsedXml, principalPrefix, messageName, tnsNamespace,
      referrerNodes);
    if (elementName === EMPTY_ELEMENT_BY_DEFAULT) {
      // WSDL 1.1 section 3.7: a header block is one message part, and this message has none to write.
      if (log) {
        log.logWarning(PART_NOT_FOUND, `${description} references message "${messageName}" without a part, and ` +
          'the message has no parts. No header block was written for it.', { ...details, wsdlMessage: messageName });
      }
      return undefined;
    }
    elementName = excludeSeparatorFromName(elementName);
    foundElement = this.findPartElement(parsedXml, principalPrefix, messageName, elementName, elementsFromWSDL,
      referrerNodes);
    if (foundElement === undefined) {
      if (messageFound) {
        this.warnMissingPartElement(parsedXml, principalPrefix, messageName, referrerNodes, log,
          `The ${this.getWrittenTag(referrerNodes[1], header, HEADER_TAG)} message "${messageName}" of operation ` +
          `"${details.operation}"`, details);
      }
      return this.createMissingMessageElement(parsedXml, principalPrefix, messageName, elementName, referrerNodes);
    }
    reportUnresolvedParts(foundElement, log, partName === undefined ? undefined : [partName]);
    return getHeaderBlockElement(this.getHeaderPartElement(parsedXml, principalPrefix, header, messageName,
      foundElement, referrerNodes), header);
  }

  /**
   * Reports a message reference whose prefix is bound to a namespace that defines no message of its local name,
   * when a message of that local name in another namespace is used instead
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName as written
   * @param {Array} referrerNodes the node holding the reference and the nodes around it, innermost first
   * @param {object} referrer { log, loadedImports, description, details }: the log (none: nothing is reported),
   *  the wsdl:import elements merged into parsedXml, the referencing element for the message and the names that
   *  identify it
   * @returns {undefined} nothing
   */
  warnMessageNamespaceMismatch(parsedXml, principalPrefix, messageName, referrerNodes, referrer) {
    const { log, loadedImports, description, details } = referrer,
      definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
      messages = getArrayFrom(getNodeByName(definitions, principalPrefix, MESSAGE_TAG)),
      { mismatch } = findComponentByQName(messages, messageName, [...referrerNodes, definitions], definitions);
    if (log && mismatch) {
      log.logWarning(QNAME_NAMESPACE_MISMATCH, `${description} references message "${messageName}" in namespace ` +
        `"${mismatch.namespace}", but ${getQNameLocal(messageName)} is only defined in ` +
        `${formatNamespaces(mismatch.definedIn)}. It was used anyway.` + this.getImportHint(definitions,
        principalPrefix, messageName, referrerNodes, loadedImports), { ...details, wsdlMessage: messageName });
    }
  }

  /**
   * Reports a reference to a wsdl:message that is not defined (WSDL 1.1 section 2.4), or a reference without its
   * message attribute
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName as written
   * @param {Array} referrerNodes the node holding the reference and the nodes around it, innermost first
   * @param {object} referrer { log, loadedImports, description, details }, see warnMessageNamespaceMismatch
   * @returns {boolean} true when the message is defined
   */
  warnMissingMessage(parsedXml, principalPrefix, messageName, referrerNodes, referrer) {
    const { log, loadedImports, description, details } = referrer,
      definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT);
    if (this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes)) {
      return true;
    }
    if (!log) {
      return false;
    }
    if (messageName === undefined || messageName === '') {
      log.logWarning(MESSAGE_NOT_FOUND, `${description} has no message attribute, so its message is unknown and ` +
        'nothing is written for it.', { ...details });
      return false;
    }
    log.logWarning(MESSAGE_NOT_FOUND, `${description} references message "${messageName}", which is not defined. ` +
      'Defined messages: ' +
      `${this.listNames(getArrayFrom(getNodeByName(definitions, principalPrefix, MESSAGE_TAG)))}. The generated ` +
      'XML contains a placeholder.' + this.getImportHint(definitions, principalPrefix, messageName, referrerNodes,
      loadedImports), { ...details, wsdlMessage: messageName });
    return false;
  }

  /**
   * Reports a message whose only part references a schema element that cannot be found (WSDL 1.1 section 2.3.1)
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName as written
   * @param {Array} referrerNodes the node holding the message reference and the nodes around it, innermost first
   * @param {Log} log the log, undefined to report nothing
   * @param {string} subject the message as the warning names it, e.g. 'The input message "tns:EchoIn" of operation
   *  "Echo"'
   * @param {object} details the names that identify the reference: the operation, and the binding of a header
   * @returns {undefined} nothing
   */
  warnMissingPartElement(parsedXml, principalPrefix, messageName, referrerNodes, log, subject, details) {
    const partElement = this.getPartElementReference(parsedXml, principalPrefix, messageName, referrerNodes);
    let local,
      predicate;
    // A part without element= is not a schema element reference.
    if (!log || !partElement) {
      return;
    }
    local = getQNameLocal(partElement.qName);
    predicate = getMissingComponentPredicate(getNodeByName(parsedXml, principalPrefix, WSDL_ROOT), log,
      ATTRIBUTE_ELEMENT, local, getQNameNamespace(partElement.qName, partElement.scopeNodes));
    log.logWarning(PART_ELEMENT_NOT_FOUND, `${subject} has a part whose schema element "${local}" ${predicate}. ` +
      'The generated XML contains a placeholder.', { ...details, wsdlMessage: messageName });
  }

  /**
   * Reports a soap:header or soap:headerfault whose part its message does not have (WSDL 1.1 section 3.7)
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName as written
   * @param {string} partName the part name as written
   * @param {Array} referrerNodes the header node and the nodes around it, innermost first
   * @param {object} referrer { log, description, details }, see warnMessageNamespaceMismatch
   * @returns {undefined} nothing
   */
  warnMissingHeaderPart(parsedXml, principalPrefix, messageName, partName, referrerNodes, referrer) {
    const { log, description, details } = referrer,
      message = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes),
      parts = getArrayFrom(getNodeByName(message, principalPrefix, PART_TAG));
    if (log) {
      log.logWarning(PART_NOT_FOUND, `${description} references part "${partName}" of message "${messageName}", ` +
        `which has no part of that name. Parts of the message: ${this.listNames(parts)}. The generated XML ` +
        'contains a placeholder.', { ...details, wsdlMessage: messageName, part: String(partName) });
    }
  }

  /**
   * Finds a part of a wsdl:message by its name
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName
   * @param {string} partName the part name
   * @param {Array} referrerNodes the node holding the message reference and the nodes around it, innermost first
   * @returns {object} the parsed part, undefined when the message has none of that name
   */
  getMessagePart(parsedXml, principalPrefix, messageName, partName, referrerNodes = []) {
    const message = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes);
    return (getArrayFrom(getNodeByName(message, principalPrefix, PART_TAG)) || []).find((candidate) => {
      return getAttributeByName(candidate, ATTRIBUTE_NAME) === String(partName);
    });
  }

  /**
   * Returns the element of the part a soap:header names (WSDL 1.1 section 3.7), out of its message's element
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {object} header the parsed soap:header node
   * @param {string} messageName the message QName
   * @param {object} messageElement the element found for the message
   * @param {Array} referrerNodes the header node and the nodes around it, innermost first
   * @returns {object} the part element, a placeholder when the part is not resolved, else the message element
   */
  getHeaderPartElement(parsedXml, principalPrefix, header, messageName, messageElement, referrerNodes = []) {
    const partName = getAttributeByName(header, ATTRIBUTE_PART);
    let partElement,
      message,
      part,
      placeholder;
    // Only an element built for a multi-part or type= message holds several parts to pick from.
    if (partName === undefined || messageElement.type !== ANONIMOUS || !Array.isArray(messageElement.children)) {
      return messageElement;
    }
    partElement = messageElement.children.find((child) => { return child.partName === String(partName); });
    if (partElement) {
      return partElement;
    }
    message = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes);
    part = this.getMessagePart(parsedXml, principalPrefix, messageName, partName, referrerNodes);
    if (part && getAttributeByName(part, ATTRIBUTE_ELEMENT)) {
      return createMissingRootElement(getAttributeByName(part, ATTRIBUTE_ELEMENT),
        [part, message, getNodeByName(parsedXml, principalPrefix, WSDL_ROOT)]);
    }
    placeholder = createMissingRootElement(String(partName), []);
    placeholder.missingReference = (part && getAttributeByName(part, ATTRIBUTE_TYPE)) || String(partName);
    return placeholder;
  }

  /**
   * finds the element from the port type operation object
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the name too look up for
   * @param {object} tnsNamespace tns namespace object
   * @param {Array} referrerNodes the node holding the message reference and the nodes around it, innermost first
   * @returns {object} the message from WSDLObject
   */
  getMessageElementNameByMessageName(parsedXml, principalPrefix, messageName, tnsNamespace, referrerNodes = []) {
    let tnsNamespacePrefix = (tnsNamespace && typeof (tnsNamespace.key) === 'string') ?
        tnsNamespace.key + ':' : THIS_NS_PREFIX,
      part, elementName,
      foundMessage = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes);

    if (foundMessage) {
      part = getNodeByName(foundMessage, principalPrefix, PART_TAG);
      elementName = this.resolvePartName(part);
      if (!elementName || Array.isArray(elementName)) {
        return messageName.replace(tnsNamespacePrefix, '');
      }
      elementName = elementName.replace(tnsNamespacePrefix, '');
    }
    return elementName;
  }

  /**
   * Finds the wsdl:message a QName references, see findComponentByQName
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName
   * @param {Array} referrerNodes the node holding the reference and the nodes around it, innermost first
   * @returns {object} the parsed message, or undefined when there is none
   */
  getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes = []) {
    const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
      messages = getArrayFrom(getNodeByName(definitions, principalPrefix, MESSAGE_TAG));
    return Array.isArray(messages) ?
      findComponentByQName(messages, messageName, [...referrerNodes, definitions], definitions).component :
      undefined;
  }

  /**
   * Returns the element QName of a message's only part, with the nodes whose namespace declarations are in
   * scope for it
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName
   * @param {Array} referrerNodes the node holding the message reference and the nodes around it, innermost first
   * @returns {object} { qName, scopeNodes } (innermost first), undefined when the message has no such part
   */
  getPartElementReference(parsedXml, principalPrefix, messageName, referrerNodes = []) {
    const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
      message = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes),
      part = message ? getNodeByName(message, principalPrefix, PART_TAG) : undefined,
      qName = part && !Array.isArray(part) ? getAttributeByName(part, ATTRIBUTE_ELEMENT) : undefined;
    return qName ? { qName, scopeNodes: [part, message, definitions] } : undefined;
  }

  /**
   * Finds the global element of a message: the one the part's element QName names, else the first one with
   * the local name
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName
   * @param {string} elementName the local name of the element
   * @param {Array} elementsFromWSDL all the elements of the document
   * @param {Array} referrerNodes the node holding the message reference and the nodes around it, innermost first
   * @returns {object} the element, undefined when none has the local name
   */
  findPartElement(parsedXml, principalPrefix, messageName, elementName, elementsFromWSDL, referrerNodes = []) {
    if (!Array.isArray(elementsFromWSDL)) {
      return undefined;
    }
    const partElement = this.getPartElementReference(parsedXml, principalPrefix, messageName, referrerNodes),
      namespace = partElement ? getQNameNamespace(partElement.qName, partElement.scopeNodes) : undefined,
      message = this.getMessageByName(parsedXml, principalPrefix, messageName, referrerNodes),
      sameName = elementsFromWSDL.filter((element) => {
        return element.name === elementName;
      });
    // Global elements of different schemas can share a local name, and so can the messages of different
    // namespaces that multi-part and type= message elements are built from.
    return (namespace !== undefined && sameName.find((element) => {
      return element.namespace === namespace;
    })) || (getMessageOfElement(sameName[0]) !== undefined && sameName.find((element) => {
      return getMessageOfElement(element) === message;
    })) || sameName[0];
  }

  /**
   * Creates the placeholder for a message whose element could not be found
   * It is the part's element when the message names one, otherwise the message itself
   * @param {object} parsedXml the content file in javascript object representation
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} messageName the message QName
   * @param {string} elementName the element name that was looked up
   * @param {Array} referrerNodes the parsed nodes that hold the message reference, innermost first
   * @returns {object} the placeholder element
   */
  createMissingMessageElement(parsedXml, principalPrefix, messageName, elementName, referrerNodes) {
    const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
      partElement = this.getPartElementReference(parsedXml, principalPrefix, messageName, referrerNodes);
    if (partElement) {
      return createMissingRootElement(partElement.qName, partElement.scopeNodes);
    }
    if (messageName) {
      return createMissingRootElement(messageName, [...referrerNodes, definitions]);
    }
    return createErrorElement({}, elementName);
  }

  resolvePartName(partElement) {
    let partIsEmpty = !partElement;
    if (partIsEmpty) {
      return EMPTY_ELEMENT_BY_DEFAULT;
    }
    return getAttributeByName(partElement, ATTRIBUTE_ELEMENT);
  }

  /**
   * Looks up for the service by binding name
   * @param {string} bindingName the object to populate
   * @param {array} services the object to populate
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {WSDLObject} wsdlObject the wsdl object we are building
   * @param {object} bindingContext { binding, definitions, bindings }: see getServicesAndPortsByBindingName
   * @returns {object} parsedXML service representation
   */
  getServiceAndExpossedInfoByBindingName(bindingName, services, principalPrefix, wsdlObject, bindingContext = {}) {
    const found = this.getServicesAndPortsByBindingName(bindingName, services, principalPrefix, wsdlObject,
      bindingContext);
    return found.length > 0 ? found[0] : undefined;
  }

  /**
   * Returns every port, of every service, that references a binding, in document order
   * @param {string} bindingName the binding name
   * @param {array} services the parsed services
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {WSDLObject} wsdlObject the wsdl object we are building
   * @param {object} bindingContext { binding, definitions, bindings }: the parsed binding, definitions and
   *  bindings, so that a port is taken only when its binding QName resolves to that binding (bindings of different
   *  namespaces can share a local name); without them ports match by local name
   * @returns {Array} { service, port } for each port, [] when none references the binding
   */
  getServicesAndPortsByBindingName(bindingName, services, principalPrefix, wsdlObject, bindingContext = {}) {
    if (!bindingName) {
      throw new UserError('Definition contains binding without required property "name".');
    }
    if (principalPrefix === undefined || principalPrefix === null) {
      throw new UserError('Definition doesn\'t contain any principal prefix.');
    }
    if (!services) {
      wsdlObject.log.logError(DOC_HAS_NO_SERVICE_MESSAGE + ' ' + bindingName);
      return [];
    }
    let found;
    try {
      const { binding, definitions, bindings } = bindingContext,
        bindingNamespace = binding ? getComponentNamespace(binding, definitions) : undefined,
        candidates = [];
      // A services value that is not an array lists no service, as before.
      Array.from(services).forEach((service) => {
        // A service without ports must not hide the ports of the services after it.
        (getArrayFrom(getNodeByName(service, principalPrefix, PORT_TAG)) || []).filter((port) => {
          return getQNameLocal(getAttributeByName(port, BINDING_TAG)) === bindingName;
        }).forEach((port) => { candidates.push({ service, port }); });
      });
      if (binding && Array.isArray(bindings)) {
        found = candidates.filter((candidate) => {
          return findComponentByQName(bindings, getAttributeByName(candidate.port, BINDING_TAG),
            [candidate.port, candidate.service, definitions], definitions).component === binding;
        });
      }
      else if (binding) {
        const sameNamespace = candidates.filter((candidate) => {
          const namespace = getQNameNamespace(getAttributeByName(candidate.port, BINDING_TAG),
            [candidate.port, candidate.service, definitions]);
          return namespace !== undefined && namespace === bindingNamespace;
        });
        found = sameNamespace.length > 0 ? sameNamespace : candidates;
      }
      else {
        found = candidates;
      }
      if (found.length === 0) {
        wsdlObject.log
          .logError(`${DOC_HAS_NO_SERVICE_PORT_MESSAGE_1} ${bindingName} ${DOC_HAS_NO_SERVICE_PORT_MESSAGE_2}`);
      }
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get service port from WSDL');
    }
    return found;
  }

  /**
   * Reports every port whose binding attribute names no wsdl:binding (WSDL 1.1 section 2.6); such a port gets no
   * requests
   * @param {Array} services the parsed services, undefined when there are none
   * @param {Array} bindings the parsed bindings
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} context { log, definitions, loadedImports }: the log, the parsed definitions and the
   *  wsdl:import elements that were merged into them ({ namespace, location })
   * @returns {undefined} nothing
   */
  validatePortBindings(services, bindings, principalPrefix, context) {
    const { log, definitions, loadedImports } = context;
    (services || []).forEach((service) => {
      const serviceName = getAttributeByName(service, NAME_TAG);
      (getArrayFrom(getNodeByName(service, principalPrefix, PORT_TAG)) || []).forEach((port) => {
        const bindingQName = getAttributeByName(port, BINDING_TAG),
          portName = getAttributeByName(port, NAME_TAG),
          scopeNodes = [port, service, definitions];
        if (bindingQName === undefined || bindingQName === '') {
          log.logWarning('PORT_BINDING_NOT_FOUND', `Port "${portName}" of service "${serviceName}" has no binding ` +
            'attribute. No requests were created for this port.', { service: serviceName, port: portName });
        }
        else if (!findComponentByQName(bindings, bindingQName, scopeNodes, definitions).component) {
          log.logWarning('PORT_BINDING_NOT_FOUND', `Port "${portName}" of service "${serviceName}" references ` +
            `binding "${bindingQName}", which is not defined. Defined bindings: ${this.listNames(bindings)}. No ` +
            'requests were created for this port.' + this.getImportHint(definitions, principalPrefix, bindingQName,
            scopeNodes, loadedImports), { service: serviceName, port: portName, binding: bindingQName });
        }
      });
    });
  }

  /**
   * Looks up for the port type operation by portype name and operation name
   * @param {string} portTypeName the port type name to look for
   * @param {string} operationName the operation name to look for
   * @param {object} parsedXml the parsed xml object from the parser
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} bindingContext { binding, log, loadedImports }: the binding the operation belongs to, the log
   *  that reports a portType or portType operation it does not resolve to, and the wsdl:import elements that were
   *  merged into parsedXml ({ namespace, location })
   * @returns {object} parsedXML porttype operation representation, {} when it cannot be found
   */
  getAbstractOperationByName(portTypeName, operationName,
    parsedXml, principalPrefix, bindingContext = {}) {
    let portTypeFound, operationReturn, operations, localPortname;
    const { binding, log, loadedImports } = bindingContext;
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    if (!portTypeName) {
      throw new UserError('Definition contains portType without required property "name".');
    }
    if (!operationName) {
      throw new UserError('Definition contains operation without required property "name".');
    }
    try {
      localPortname = getQNameLocal(portTypeName);
      const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
        arrayPortTypes = getArrayFrom(getNodeByName(definitions, principalPrefix, PORT_TYPE_TAG)),
        // The binding's own type keeps the prefix that getAbstractDefinitionName strips for the target namespace.
        portTypeReference = (binding && getAttributeByName(binding, ATTRIBUTE_TYPE)) || portTypeName,
        { component, mismatch } = findComponentByQName(arrayPortTypes, portTypeReference, [binding, definitions],
          definitions);
      portTypeFound = component;
      if (mismatch && log) {
        const bindingName = getAttributeByName(binding, NAME_TAG);
        log.logWarning(QNAME_NAMESPACE_MISMATCH, `Binding "${bindingName}" references portType ` +
          `"${portTypeReference}" in namespace "${mismatch.namespace}", but ${localPortname} is only defined in ` +
          `${formatNamespaces(mismatch.definedIn)}. It was used anyway.` + this.getImportHint(definitions,
          principalPrefix, portTypeReference, binding, loadedImports),
        { binding: bindingName, portType: portTypeReference });
      }
      // WSDL 1.1 section 2.5: without the portType no message is known, so the request keeps an empty body.
      if (!portTypeFound) {
        if (log) {
          const bindingName = getAttributeByName(binding, NAME_TAG),
            portTypeQName = getAttributeByName(binding, ATTRIBUTE_TYPE);
          log.logWarning('PORTTYPE_NOT_FOUND', `Binding "${bindingName}" references portType "${portTypeQName}", ` +
            `which is not defined. Defined portTypes: ${this.listNames(arrayPortTypes)}. Its requests have no body ` +
            'and no examples.' + this.getImportHint(definitions, principalPrefix, portTypeQName, binding,
            loadedImports),
          { binding: bindingName, portType: portTypeQName });
        }
        return {};
      }
      operations = getArrayFrom(getNodeByName(portTypeFound, principalPrefix, OPERATION_TAG));

      // Overloaded operations (W11-OPERATION-OVERLOADING) still take the first one of that name.
      operationReturn = operations && operations.find((operation) => {
        return getAttributeByName(operation, NAME_TAG) === operationName;
      });
      if (!operationReturn) {
        if (log) {
          const bindingName = getAttributeByName(binding, NAME_TAG);
          log.logWarning('PORTTYPE_OPERATION_NOT_FOUND', `Binding "${bindingName}" has operation "${operationName}", ` +
            `but portType "${localPortname}" has no operation with that name. portType operations: ` +
            `${this.listNames(operations)}. The request has no body and no examples.`,
          { binding: bindingName, portType: localPortname, operation: operationName });
        }
        return {};
      }

      return operationReturn;
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get port type from WSDL');
    }
  }

  /**
   * Lists the names of WSDL components for a warning message
   * @param {Array} components the parsed components, undefined when there are none
   * @returns {string} the names separated by commas, 'none' when there are none
   */
  listNames(components) {
    const names = (components || []).map((component) => { return getAttributeByName(component, NAME_TAG); });
    return names.length > 0 ? names.join(', ') : 'none';
  }

  /**
   * Names the wsdl:import that a missing component of a QName's namespace was expected from, and was not loaded
   * @param {object} definitions the parsed definitions
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {string} qName the reference as written
   * @param {object} referrer the parsed node holding the reference, or that node and the nodes around it
   *  (innermost first), whose declarations are in scope for it
   * @param {Array} loadedImports { namespace, location } of the wsdl:import elements merged into the definitions
   * @returns {string} the hint, preceded by a space, '' when no wsdl:import of that namespace and with a location
   *  was left unloaded
   */
  getImportHint(definitions, principalPrefix, qName, referrer, loadedImports = []) {
    const namespace = getQNameNamespace(qName, [].concat(referrer, definitions)),
      imports = getArrayFrom(getNodeByName(definitions, principalPrefix, IMPORT_TAG)) || [],
      expectedImport = namespace === undefined ? undefined : imports.find((wsdlImport) => {
        const location = getAttributeByName(wsdlImport, ATTRIBUTE_LOCATION);
        // Without a location there is no file to name; a merged import did load, so the component is not there.
        return getAttributeByName(wsdlImport, ATTRIBUTE_NAMESPACE) === namespace && location !== undefined &&
          !loadedImports.some((loaded) => { return loaded.namespace === namespace && loaded.location === location; });
      });
    return expectedImport ? ' It is expected from wsdl:import location="' +
      `${getAttributeByName(expectedImport, ATTRIBUTE_LOCATION)}", which was not loaded.` : '';
  }

  /**
   * Looks up for the style property in the binding operation tag
   * @param {string} bindingOperation the binding operation object
   * @param {string} bindingTagInfo the binding's binding son tag information
   * @returns {string} the style's property's value property
   */
  getStyleFromBindingOperation(bindingOperation, bindingTagInfo) {
    if (!bindingOperation || typeof bindingOperation !== 'object') {
      throw new UserError('Definition contains invalid binding operation.');
    }
    try {
      if (bindingTagInfo.protocol === SOAP_PROTOCOL ||
        bindingTagInfo.protocol === SOAP12_PROTOCOL) {
        return getAttributeByName(getNodeByName(bindingOperation, bindingTagInfo.protocolPrefix, OPERATION_TAG),
          ATTRIBUTE_STYLE);
      }
    }
    catch (error) {
      return '';
    }
    return '';
  }


  /**
   * Looks up for the soapAction property in the binding operation tag
   * @param {string} bindingOperation the binding operation object
   * @param {string} bindingTagInfo the binding's binding son tag information
   * @returns {string} the style's property's value property
   */
  getSOAPActionFromBindingOperation(bindingOperation, bindingTagInfo) {
    if (!bindingOperation || typeof bindingOperation !== 'object') {
      throw new UserError('Definition contains invalid binding operation.');
    }
    try {
      if (bindingTagInfo.protocol === SOAP_PROTOCOL ||
        bindingTagInfo.protocol === SOAP12_PROTOCOL) {
        return getAttributeByName(getNodeByName(bindingOperation, bindingTagInfo.protocolPrefix, OPERATION_TAG),
          ATTRIBUTE_SOAP_ACTION);
      }
    }
    catch (error) {
      return '';
    }
    return '';
  }

  /**
   * Looks up for the style property in the binding operation tag
   * @param {string} bindingOperation the binding operation object
   * @param {string} bindingTagInfo the binding's binding son tag information
   * @returns {string} the style's property's value property
   */
  getLocationFromBindingOperation(bindingOperation, bindingTagInfo) {
    if (!bindingOperation || typeof bindingOperation !== 'object') {
      throw new UserError('Definition contains invalid binding operation.');
    }
    try {
      if (bindingTagInfo.protocol === HTTP_PROTOCOL) {
        return getAttributeByName(getNodeByName(bindingOperation, bindingTagInfo.protocolPrefix, OPERATION_TAG),
          ATTRIBUTE_LOCATION);
      }
    }
    catch (error) {
      return '';
    }
    return '';
  }

  /**
   * Get the port type operations of the document
   * always returns an array
   * @param {object} parsedXml the binding operation object
   * @returns {Array} the information of the por type operations
   */
  getPortTypeOperations(parsedXml) {
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    try {
      let operations = [];
      const principalPrefix = getPrincipalPrefix(parsedXml, WSDL_ROOT),
        definitions = parsedXml[principalPrefix + WSDL_ROOT],
        portTtypes = definitions[principalPrefix + PORT_TYPE_TAG];

      if (portTtypes && Array.isArray(portTtypes)) {
        operations = portTtypes.map((portType) => {
          return portType[principalPrefix + OPERATION_TAG];
        }, []);
        return operations.flat();
      }
      return portTtypes[principalPrefix + OPERATION_TAG];
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get portypes from WSDL');
    }
  }

  /**
   * gets the next information from the binding tag:
   * name, protocol, protocol prefix and the default verb
   * @param {object} binding the WSDL's binding object
   * @param {NameSpace} soapNamespace the soap namespace information
   * @param {NameSpace} soap12Namespace the sopa 1.2 namespace information
   * @param {NameSpace} httpNamespace the http namespace information
   * @param {Array} allNameSpaces All namespaces present in wsdl definition
   * @returns {object} a new object with the information
   */
  getBindingInfoFromBindingTag(binding, soapNamespace, soap12Namespace, httpNamespace, allNameSpaces) {
    if (!binding || typeof binding !== 'object') {
      throw new UserError('Definition contains invalid binding.');
    }
    let protocol = '',
      verb = '',
      protocolPrefix = '',
      bindingName = '',
      namespace = Object.keys(binding).find((key) => {
        if (key.includes(BINDING_TAG)) {
          return true;
        }
      }),
      isProtocolSoap12,
      isProtocolSoap,
      isProtocolHttp;

    if (namespace === undefined) {
      throw new UserError('Definition contains a binding for which namespace could not be found.');
    }

    const protocolKey = getQNamePrefix(namespace);
    protocolPrefix = getQNamePrefixFilter(namespace);

    /**
     * There can be multiple namespaces defined with same binding URL.
     * In such cases detect binding namespaces by going through all namespaces and
     *  identifying correct one via URL.
     */
    isProtocolSoap12 = soap12Namespace && (protocolKey === soap12Namespace.key ||
      _.some(allNameSpaces, (namespace) => {
        return soap12Namespace.url === namespace.url && soap12Namespace.key !== namespace.key;
      }));

    if (!isProtocolSoap12) {
      isProtocolSoap = soapNamespace && (protocolKey === soapNamespace.key ||
        _.some(allNameSpaces, (namespace) => {
          return soapNamespace.url === namespace.url && soapNamespace.key !== namespace.key;
        }));
    }

    if (!isProtocolSoap12 && !isProtocolSoap) {
      isProtocolHttp = httpNamespace && (protocolKey === httpNamespace.key ||
        _.some(allNameSpaces, (namespace) => {
          return httpNamespace.url === namespace.url && httpNamespace.key !== namespace.key;
        }));
    }

    if (isProtocolSoap12) {
      protocol = SOAP12_PROTOCOL;
      verb = POST_METHOD;
    }
    else if (isProtocolSoap) {
      protocol = SOAP_PROTOCOL;
      verb = POST_METHOD;
    }
    else if (isProtocolHttp) {
      protocol = HTTP_PROTOCOL;
      verb = getHttpVerb(getAttributeByName(binding[namespace], ATTRIBUTE_VERB));
    }
    else if (protocolKey === '') {
      const innerBinding = getNodeByName(binding, protocolPrefix, BINDING_TAG),
        transport = getAttributeByName(innerBinding, ATTRIBUTE_TRANSPORT),
        xmlns = getAttributeByName(innerBinding, XMLNS_ATTRIBUTE);
      if (transport === SOAP_TRANSPORT_URL && xmlns === SOAP_NS_URL) {
        protocol = SOAP_PROTOCOL;
        verb = POST_METHOD;
      }
      else if (transport === SOAP_TRANSPORT_URL && xmlns === SOAP_12_NS_URL) {
        protocol = SOAP12_PROTOCOL;
        verb = POST_METHOD;
      }
    }
    else {
      throw new UserError('Definition contains a binding for which protocol could not be determined.');
    }

    bindingName = getAttributeByName(binding, ATTRIBUTE_NAME);

    return {
      protocol: protocol,
      protocolPrefix: protocolPrefix,
      verb: verb,
      bindingName: bindingName
    };
  }

  /**
   * gets the http method for the operation
   * @param {object} bindingOperation the binding operation object
   * @param {object} httpNamespace the wsdl http namespace object
   * @returns {string} the verb
   */
  getOperationHttpMethod(bindingOperation, httpNamespace) {
    let readVerb = getAttributeByName(bindingOperation, httpNamespace.key + XML_NAMESPACE_SEPARATOR +
      ATTRIBUTE_METHOD);
    return getHttpVerb(readVerb);
  }

  /**
   * gets the operation's mime content information
   * @param {object} bindingOperation the binding operation object
   * @param {string} principalPrefix the wsdl http namespace object
   * @param {string} tag the tag for input or output
   * @returns {string} the verb
   */
  getMimeContentInfo(bindingOperation, principalPrefix, tag) {
    try {
      const input = getNodeByName(bindingOperation, principalPrefix, tag);
      let mimeXMLTag,
        urlEncoded,
        mimeContentTag = getNodeByName(input, '', MIME_CONTENT_TAG);
      if (mimeContentTag) {
        let mime = new BindingExtraInformation();
        mime.mimeType = MIME_TYPE_CONTENT;
        mime.type = getAttributeByName(mimeContentTag, ATTRIBUTE_TYPE);
        return mime;
      }
      urlEncoded = getNodeByName(input, '', URL_ENCODED_TAG);
      if (urlEncoded !== undefined) {
        let mime = new BindingExtraInformation();
        mime.mimeType = URL_ENCODED_GET;
        return mime;
      }
      mimeXMLTag = getNodeByName(input, '', MIME_XML_TAG);
      if (mimeXMLTag) {
        let mime = new BindingExtraInformation();
        mime.mimeType = MIME_TYPE_XML;
        mime.part = getAttributeByName(mimeXMLTag, ATTRIBUTE_PART);
        return mime;
      }
    }
    catch (error) {
      return undefined;
    }
  }

}

module.exports = {
  WsdlInformationService11
};
