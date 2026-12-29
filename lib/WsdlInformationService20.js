const
  _ = require('lodash'),
  {
    getNodeByName,
    getAttributeByName,
    THIS_NS_PREFIX,
    getDocumentationStringFromNode,
    SERVICE_TAG
  } = require('./WsdlParserCommon'),
  {
    getArrayFrom
  } = require('./utils/objectUtils'),
  {
    getHttpVerb,
    GET_METHOD,
    POST_METHOD
  } = require('../lib/utils/httpUtils'),
  WSDL_ROOT = 'description',
  WSDL_NS_URL = 'http://www.w3.org/ns/wsdl',
  SOAP_NS_URL = 'http://www.w3.org/ns/wsdl/soap',
  SOAP_NS_KEY = 'xmlns:wsoap',
  HTTP_NS_KEY = 'xmlns:whttp',
  SOAP_12_NS_URL = 'http://www.w3.org/ns/wsdl/soap',
  HTTP_NS_URL = 'http://www.w3.org/ns/wsdl/http',
  ATTRIBUTE_TYPE = 'type',
  TNS_NS_KEY = 'xmlns:tns',
  ATTRIBUTE_METHOD_DEFAULT = 'methodDefault',
  ATTRIBUTE_METHOD = 'method',
  ATTRIBUTE_REF = 'ref',
  ATTRIBUTE_NAME = 'name',
  ATTRIBUTE_VERSION = 'version',
  ATTRIBUTE_PROTOCOL = 'protocol',
  SOAP11_VERSION = '1.1',
  SOAP12_VERSION = '1.2',
  SOAP11_HTTP_PROTOCOL_URI = 'http://www.w3.org/2006/01/soap11/bindings/HTTP/',
  UNKNOWN_SOAP_VERSION = 'UNKNOWN_SOAP_VERSION',
  OPERATION_TAG = 'operation',
  ENDPOINT_TAG = 'endpoint',
  BINDING_TAG = 'binding',
  INTERNAL_FAULT_TAG = 'fault',
  DOCUMENTATION_TAG = 'documentation',
  NAME_TAG = 'name',
  INPUT_TAG = 'input',
  HEADER_TAG = 'header',
  OUTPUT_TAG = 'output',
  OUTFAULT_TAG = 'outfault',
  ADDRESS_TAG = 'address',
  INTERFACE_TAG = 'interface',
  ATTRIBUTE_ELEMENT = 'element',
  ATTRIBUTE_MUST_UNDERSTAND = 'mustUnderstand',
  ATTRIBUTE_LOCATION = 'location',
  ATTRIBUTE_EXTENDS = 'extends',
  ATTRIBUTE_PATTERN = 'pattern',
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_',
  // WSDL 2.0 Part 1 section 2.4.3: an operation without a pattern is in-out.
  DEFAULT_PATTERN = 'http://www.w3.org/ns/wsdl/in-out',
  // Part 2 sections 2.2-2.3: these start with a message from the service, so a client has no request to send.
  SERVICE_INITIATED_PATTERNS = ['http://www.w3.org/ns/wsdl/out-only', 'http://www.w3.org/ns/wsdl/robust-out-only',
    'http://www.w3.org/ns/wsdl/out-in', 'http://www.w3.org/ns/wsdl/out-optional-in'],
  QNAME_NAMESPACE_MISMATCH = 'QNAME_NAMESPACE_MISMATCH',
  DUPLICATE_BINDING_OPERATION = 'DUPLICATE_BINDING_OPERATION',
  INTERFACE_WITHOUT_OPERATIONS = 'INTERFACE_WITHOUT_OPERATIONS',
  INTERFACE_NOT_FOUND = 'INTERFACE_NOT_FOUND',
  INTERFACE_OPERATION_NOT_FOUND = 'INTERFACE_OPERATION_NOT_FOUND',
  INTERFACE_FAULT_NOT_FOUND = 'INTERFACE_FAULT_NOT_FOUND',
  SERVICE_INITIATED_OPERATION_SKIPPED = 'SERVICE_INITIATED_OPERATION_SKIPPED',
  XML_POLICY = 'http://schemas.xmlsoap.org/ws/2004/09/policy',
  SCHEMA_NS_URL = 'http://www.w3.org/2001/XMLSchema',
  TARGETNAMESPACE_KEY = 'targetNamespace',
  {
    HTTP_PROTOCOL,
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL,
    EMPTY_ELEMENT_BY_DEFAULT
  } = require('./constants/processConstants'),
  WsdlError = require('./WsdlError'),
  UserError = require('./UserError'),
  {
    XML_NAMESPACE_SEPARATOR,
    getQNameLocal
  } = require('./utils/XMLParsedUtils'),
  {
    DOC_HAS_NO_SERVICE_MESSAGE,
    DOC_HAS_NO_SERVICE_PORT_MESSAGE_1,
    DOC_HAS_NO_SERVICE_PORT_MESSAGE_2
  } = require('./constants/messageConstants'),
  {
    createErrorElement,
    createMissingRootElement,
    createEmptyElement,
    getQNameNamespace
  } = require('./utils/WSDLElementUtils'),
  {
    findComponentByQName,
    getComponentNamespace,
    formatNamespaces
  } = require('./utils/componentNamespaces');

class WsdlInformationService20 {
  constructor() {
    this.version = '2.0';
    this.InputTagName = INPUT_TAG;
    this.HeaderTagName = HEADER_TAG;
    this.NameTag = NAME_TAG;
    this.OutputTagName = OUTPUT_TAG;
    this.FaultTagName = OUTFAULT_TAG;
    this.SOAPNamesapceURL = SOAP_NS_URL;
    this.SOAPNamesapceURL = SOAP_NS_URL;
    this.SOAP12NamesapceURL = SOAP_12_NS_URL;
    this.SOAPNamespaceKey = SOAP_NS_KEY;
    this.SchemaNamespaceURL = SCHEMA_NS_URL;
    this.RootTagName = WSDL_ROOT;
    this.WSDLNamespaceURL = WSDL_NS_URL;
    this.HTTPNamespaceKey = HTTP_NS_KEY;
    this.HTTPNamespaceURL = HTTP_NS_URL;
    this.THISNamespaceKey = TNS_NS_KEY;
    this.TargetNamespaceKey = TARGETNAMESPACE_KEY;
    this.XMLPolicyURL = XML_POLICY;
    this.AbstractInterfaceTag = INTERFACE_TAG;
    this.ConcreteInterfaceTag = BINDING_TAG;
    this.ConcreteServiceTag = SERVICE_TAG;
    // The interface operation each binding operation (listed or defaulted) of the bindings read so far is bound to.
    this.interfaceOperations = new WeakMap();
  }

  /**
  * gets the binding operation name from the binding object
  * @param {object} bindingOperation the WSDL Binding operation
  * @param {object} tnsNamespace tns namespace object
  * @returns {string} the fault tag name
  */
  getBindingOperationName(bindingOperation, tnsNamespace) {
    let tnsNamespacePrefix = (tnsNamespace && tnsNamespace.key === 'string') ? tnsNamespace.key + ':' : THIS_NS_PREFIX;

    return getAttributeByName(bindingOperation, ATTRIBUTE_REF).replace(tnsNamespacePrefix, '');
  }

  /**
  * gets the interface name corresponding to the sent binding
  * @param {string} binding the binding object from wsdl
  * @returns {string} the local name of the interface, '' when the binding names none
  */
  getAbstractDefinitionName(binding) {
    return getQNameLocal(getAttributeByName(binding, INTERFACE_TAG));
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
  * Looks up for the style property in the binding operation tag
  * @param {string} bindingOperation the binding operation object
  * @param {string} bindingTagInfo the binding's binding son tag information
  * @returns {string} the style's property's value property
  */
  getStyleFromBindingOperation() {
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
        return getAttributeByName(bindingOperation, bindingTagInfo.protocolPrefix + ':action');
      }
    }
    catch (error) {
      return '';
    }
    return '';
  }

  /**
 * Returns an xpath for an operation
 * @param {string} bindingName binding name
 * @param {string} operationName self operation name
 * @param {string} wsdlNamespaceUrl wsdl url namespace
 * @param {string} tnsNamespace tnsNamespace information
 * @returns {object} object with xpath and url
 */
  getOperationxPathInfo(bindingName, operationName, wsdlNamespaceUrl, tnsNamespace) {
    return {
      xpath: `//${WSDL_ROOT}//${BINDING_TAG}[@${ATTRIBUTE_NAME}="${bindingName}"]` +
        `//${OPERATION_TAG}[@${ATTRIBUTE_REF}="${tnsNamespace.key + ':' + operationName}"]`,
      wsdlNamespaceUrl: wsdlNamespaceUrl
    };
  }

  /**
   * Gets the service url
   * if the service port is not defined return empty string
   * @param {object} serviceEndpoint the service endpoint element tag information
   * @param {object} bindingOperation the binding operation element tag information
   * @param {object} bindingTagInfo the binding information for the binding
   * @param {function} decodeFunction a function to decode the url
   * @returns {string} the service url
   */
  getServiceURL(serviceEndpoint, bindingOperation, bindingTagInfo, decodeFunction) {
    if (!_.isObject(serviceEndpoint)) {
      return '';
    }
    let serviceLocation = this.getLocationFromBindingOperation(bindingOperation, bindingTagInfo);
    serviceLocation = serviceLocation ? serviceLocation : '';

    return decodeFunction(this.getPortAddress(serviceEndpoint) + serviceLocation);
  }

  /**
   * Returns the address of an endpoint
   * @param {object} serviceEndpoint the service->endpoint element tag information
   * @returns {string} the address as written, undefined when the endpoint has none
   */
  getPortAddress(serviceEndpoint) {
    return _.isObject(serviceEndpoint) ? getAttributeByName(serviceEndpoint, ADDRESS_TAG) : undefined;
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
   * @param {*} serviceEndpoint the service->endpoint element tag information
   * @returns {string} the service port name
   */
  getPortName(serviceEndpoint) {
    return serviceEndpoint ? getAttributeByName(serviceEndpoint, NAME_TAG) : '';
  }

  /**
   * Looks up for the style property in the binding operation tag
   * @param {string} operation the binding operation object
   * @param {string} bindingTagInfo the binding's binding son tag information
   * @returns {string} the style's property's value property
   */
  getLocationFromBindingOperation(operation, bindingTagInfo) {
    if (!operation || typeof operation !== 'object') {
      throw new UserError('Definition contains invalid operation.');
    }
    try {
      if (bindingTagInfo.protocol === HTTP_PROTOCOL) {
        return getAttributeByName(operation, bindingTagInfo.protocolPrefix +
          XML_NAMESPACE_SEPARATOR + ATTRIBUTE_LOCATION);
      }
    }
    catch (error) {
      return '';
    }
    return '';
  }

  /**
   * Gets the documentation from the operation in a interface tag
   * if not found returns empty string
   * @param {*} interfaceOperation the wsdl interface operation object from interface tag
   * @param {string} principalPrefix the documents principal prefix
   * @returns {string} the documentation value
   */
  getOperationDocumentation(interfaceOperation, principalPrefix) {
    try {
      let documentation = getNodeByName(interfaceOperation, principalPrefix, DOCUMENTATION_TAG);
      return documentation ? getDocumentationStringFromNode(documentation) : '';
    }
    catch (error) {
      return '';
    }
  }

  /**
   * gets the next information from the binding tag:
   * name, protocol, protocol prefix and the default verb
   * @param {*} binding the binding node to look up for information
   * @param {NameSpace} soapNamespace the documents found namespace
   * @param {NameSpace} soap12Namespace the documentos found namespace
   * @param {NameSpace} httpNamespace the documentos found namespace
   * @param {Array} allNameSpaces All namespaces present in wsdl definition
   * @param {object} log the log that reports a wsoap:version that is neither 1.1 nor 1.2, undefined for none
   * @returns {object} the protocol information
   */
  getBindingInfoFromBindingTag(binding, soapNamespace, soap12Namespace, httpNamespace, allNameSpaces, log) {
    const type = getAttributeByName(binding, ATTRIBUTE_TYPE),
      bindingName = getAttributeByName(binding, ATTRIBUTE_NAME);
    let protocol = '',
      verb = '',
      readVerb = '',
      protocolPrefix = '';

    if ((soapNamespace && type === SOAP_NS_URL) || (soap12Namespace && type === SOAP_12_NS_URL)) {
      let namespaceKey = soapNamespace ? soapNamespace.key : soap12Namespace.key,
        version = getAttributeByName(binding, namespaceKey + XML_NAMESPACE_SEPARATOR + ATTRIBUTE_VERSION);

      /**
       * There can be multiple namespaces defined with same binding URL.
       * In such cases detect binding namespaces by going through all namespaces and
       *  identifying correct one via URL.
       */
      _.forEach(allNameSpaces, (namespace) => {
        if (_.get(soap12Namespace, 'url', _.get(soapNamespace, 'url')) === namespace.url &&
          namespaceKey !== namespace.key) {
          let currVersion = getAttributeByName(binding, namespace.key + XML_NAMESPACE_SEPARATOR + ATTRIBUTE_VERSION);

          if (currVersion) {
            version = currVersion;
            namespaceKey = namespace.key;
            return false;
          }
        }
      });

      // wsoap:protocol may be written with another prefix of the SOAP namespace than the version.
      const soapProtocol = [namespaceKey].concat(_.filter(allNameSpaces, (namespace) => {
        return _.get(soap12Namespace, 'url', _.get(soapNamespace, 'url')) === namespace.url;
      }).map((namespace) => { return namespace.key; })).map((key) => {
        return getAttributeByName(binding, key + XML_NAMESPACE_SEPARATOR + ATTRIBUTE_PROTOCOL);
      }).find((value) => { return value !== undefined; });
      // {soap version} defaults to "1.2" (Part 2 section 5.4.4); without a version, the SOAP 1.1 protocol URI of the
      // WSDL 2.0 SOAP 1.1 Binding note says 1.1 is meant, and a 1.2 envelope would be rejected.
      protocol = version === SOAP11_VERSION || version === undefined && soapProtocol === SOAP11_HTTP_PROTOCOL_URI ?
        SOAP_PROTOCOL : SOAP12_PROTOCOL;
      verb = POST_METHOD;
      protocolPrefix = namespaceKey;
      if (log && version !== undefined && version !== SOAP11_VERSION && version !== SOAP12_VERSION) {
        log.logWarning(UNKNOWN_SOAP_VERSION, `Binding "${bindingName}" has ${namespaceKey}:version "${version}", ` +
          'which is neither "1.1" nor "1.2". It was converted as SOAP 1.2, the WSDL 2.0 default.',
        { binding: bindingName, version: String(version) });
      }
    }
    else if (httpNamespace && type === HTTP_NS_URL) {
      protocol = HTTP_PROTOCOL;
      readVerb = getAttributeByName(binding, httpNamespace.key + XML_NAMESPACE_SEPARATOR +
        ATTRIBUTE_METHOD_DEFAULT);
      protocolPrefix = httpNamespace.key;

      /**
       * There can be multiple namespaces defined with same binding URL.
       * In such cases detect binding namespaces by going through all namespaces and
       *  identifying correct one via URL.
       */
      _.forEach(allNameSpaces, (namespace) => {
        if (_.get(httpNamespace, 'url') === namespace.url && _.get(httpNamespace, 'key') !== namespace.key) {
          let currReadVerb = getAttributeByName(binding, namespace.key + XML_NAMESPACE_SEPARATOR +
            ATTRIBUTE_METHOD_DEFAULT);

          if (currReadVerb) {
            readVerb = currReadVerb;
            protocolPrefix = namespace.key;
            return false;
          }
        }
      });

      if (!readVerb) {
        verb = undefined;
      }
      else {
        verb = getHttpVerb(readVerb);
      }
    }
    else {
      throw new UserError('Definition contains a binding for which protocol could not be determined.');
    }
    return {
      protocol: protocol,
      protocolPrefix: protocolPrefix,
      verb: verb,
      bindingName: bindingName
    };
  }

  /**
   * Looks up for the service port by binding name
   * @param {string} bindingName the object to populate
   * @param {array} services the object to populate
   * @param {string} principalPrefix the object to populate
   * @param {WSDLObject} wsdlObject object we are building
   * @returns {object} parsed service port representation
   */
  getServiceAndExpossedInfoByBindingName(bindingName, services, principalPrefix, wsdlObject) {
    const found = this.getServicesAndPortsByBindingName(bindingName, services, principalPrefix, wsdlObject);
    return found.length > 0 ? found[0] : undefined;
  }

  /**
   * Returns every endpoint, of every service, that references a binding, in document order
   * @param {string} bindingName the binding name
   * @param {array} services the parsed services
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {WSDLObject} wsdlObject object we are building
   * @returns {Array} { service, port } for each endpoint, [] when none references the binding
   */
  getServicesAndPortsByBindingName(bindingName, services, principalPrefix, wsdlObject) {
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
      // A services value that is not an array lists no service, as before.
      found = Array.from(services).reduce((result, service) => {
        // A service without endpoints must not hide the endpoints of the services after it.
        (getArrayFrom(getNodeByName(service, principalPrefix, ENDPOINT_TAG)) || []).forEach((endpoint) => {
          if (getQNameLocal(getAttributeByName(endpoint, BINDING_TAG)) === bindingName) {
            result.push({ service, port: endpoint });
          }
        });
        return result;
      }, []);
      if (found.length === 0) {
        wsdlObject.log
          .logError(`${DOC_HAS_NO_SERVICE_PORT_MESSAGE_1} ${bindingName} ${DOC_HAS_NO_SERVICE_PORT_MESSAGE_2}`);
      }
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get service endpoint from WSDL');
    }
    return found;
  }

  /**
   * Whether a binding is reusable: it names no interface, so each service that applies it gives its own
   * (WSDL 2.0 Part 1 section 2.9.1)
   * @param {object} binding the parsed binding
   * @returns {boolean} true when the binding has no interface attribute
   */
  isReusableBinding(binding) {
    return typeof getAttributeByName(binding, INTERFACE_TAG) !== 'string';
  }

  /**
   * Looks up for the interface operation by portype name and operation name
   * @param {string} interfaceName the interface name to look for
   * @param {string} operationName the operation name to look for
   * @param {object} parsedXml the parsed xml object from the parser
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} bindingContext { bindingOperation }: the binding operation, listed or defaulted, that
   *  getEffectiveBindingOperations resolved; without it the operation is looked up by local name
   * @returns {object} parsedXML interface operation representation, {} when it cannot be found
   */
  getAbstractOperationByName(interfaceName, operationName,
    parsedXml, principalPrefix, bindingContext = {}) {
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    const resolved = bindingContext.bindingOperation && this.interfaceOperations.get(bindingContext.bindingOperation);
    if (resolved) {
      return resolved.operation || {};
    }
    if (!interfaceName) {
      throw new UserError('Definition contains interface without required property "name".');
    }
    if (!operationName) {
      throw new UserError('Definition contains operation without required property "name".');
    }
    try {
      const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
        localName = getQNameLocal(operationName),
        found = this.getAvailableInterfaceOperations(this.getInterfaceClosure(
          this.getInterfaceByInterfaceName(interfaceName, parsedXml, principalPrefix), definitions, principalPrefix),
        definitions, principalPrefix).find((available) => {
          return getAttributeByName(available.operation, NAME_TAG) === localName;
        });
      return found ? found.operation : {};
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get portType from WSDL');
    }
  }

  /**
   * Looks up for the interface operation by portype name and operation name
   * @param {string} interfaceName the interface name to look for
   * @param {object} parsedXml the parsed xml object from the parser
   * @param {string} principalPrefix the principal wsdl prefix
   * @returns {object} parsedXML porttype operation representation
   */
  getInterfaceByInterfaceName(interfaceName, parsedXml, principalPrefix) {
    let WSDLFoundInterface;
    if (!parsedXml || typeof parsedXml !== 'object') {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    if (!interfaceName) {
      throw new UserError('Definition contains interface without required property "name".');
    }
    try {
      const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
        arrayInterfaces = getArrayFrom(getNodeByName(definitions, principalPrefix, INTERFACE_TAG)),
        localName = getQNameLocal(interfaceName);
      WSDLFoundInterface = (arrayInterfaces || []).find((actualInterface) => {
        return getAttributeByName(actualInterface, NAME_TAG) === localName;
      });
      return WSDLFoundInterface;
    }
    catch (error) {
      if (error instanceof UserError) {
        throw error;
      }

      throw new WsdlError('Cannot get interface from WSDL');
    }
  }

  /**
   * Resolves an interface QName (WSDL 2.0 Part 1 section 2.17), reporting a reference to an interface that is not
   * defined, or that is only defined in another namespace
   * @param {string} reference the interface QName as written
   * @param {Array} scopeNodes the parsed nodes whose namespace declarations are in scope for it, innermost first
   * @param {object} definitions the parsed description
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} referrer { log, description, details, consequence }: the log, the start of the message up to
   *  'interface "<reference>"' (e.g. 'Binding "B" references'), the warning details, and what a missing interface
   *  means for the referrer
   * @returns {object} the parsed interface, undefined when none has the local name
   */
  resolveInterface(reference, scopeNodes, definitions, principalPrefix, referrer = {}) {
    const interfaces = getArrayFrom(getNodeByName(definitions, principalPrefix, INTERFACE_TAG)),
      { component, mismatch } = findComponentByQName(interfaces, reference, scopeNodes, definitions),
      { log, description, details, consequence } = referrer;
    if (log && mismatch) {
      log.logWarning(QNAME_NAMESPACE_MISMATCH, `${description} interface "${reference}" in namespace ` +
        `"${mismatch.namespace}", but ${getQNameLocal(reference)} is only defined in ` +
        `${formatNamespaces(mismatch.definedIn)}. It was used anyway.`, details);
    }
    if (log && !component) {
      log.logWarning(INTERFACE_NOT_FOUND, `${description} interface "${reference}", which is not defined. Defined ` +
        `interfaces: ${this.listNames(interfaces)}. ${consequence}`, details);
    }
    return component;
  }

  /**
   * Returns an interface and every interface it extends, directly or indirectly (WSDL 2.0 Part 1 section 2.2.1)
   * @param {object} interfaceNode the parsed interface, undefined for none
   * @param {object} definitions the parsed description
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} log the log that reports an extended interface that does not resolve, undefined for none
   * @returns {Array} the parsed interfaces, breadth-first from interfaceNode, each once
   */
  getInterfaceClosure(interfaceNode, definitions, principalPrefix, log) {
    const closure = [],
      pending = [interfaceNode];
    while (pending.length > 0) {
      const current = pending.shift();
      // A node seen before ends a cycle (a extends b extends a) or the second path of a diamond.
      if (current && !closure.includes(current)) {
        const interfaceName = getAttributeByName(current, NAME_TAG),
          extended = getAttributeByName(current, ATTRIBUTE_EXTENDS);
        closure.push(current);
        (typeof extended === 'string' ? extended.trim().split(/\s+/).filter(Boolean) : []).forEach((reference) => {
          pending.push(this.resolveInterface(reference, [current, definitions], definitions, principalPrefix, {
            log,
            description: `Interface "${interfaceName}" extends`,
            details: { interface: interfaceName, extends: reference },
            consequence: 'Nothing is inherited from it.'
          }));
        });
      }
    }
    return closure;
  }

  /**
   * Lists the operations available in the first interface of a closure: its own and the inherited ones
   * (WSDL 2.0 Part 1 section 2.2.1)
   * @param {Array} closure the interfaces, from getInterfaceClosure
   * @param {object} definitions the parsed description
   * @param {string} principalPrefix the principal wsdl prefix
   * @returns {Array} { operation, interface } in closure order, one per operation QName
   */
  getAvailableInterfaceOperations(closure, definitions, principalPrefix) {
    const available = [],
      names = new Set();
    closure.forEach((interfaceNode) => {
      const namespace = getComponentNamespace(interfaceNode, definitions);
      (getArrayFrom(getNodeByName(interfaceNode, principalPrefix, OPERATION_TAG)) || []).forEach((operation) => {
        // An operation is identified by its QName, so one inherited twice is one operation; the first one wins.
        // One without a name (required, Part 1 section 2.4.2) can be neither referenced nor named.
        const name = getAttributeByName(operation, NAME_TAG),
          key = JSON.stringify([namespace, name]);
        if (typeof name === 'string' && !names.has(key)) {
          names.add(key);
          available.push({ operation, interface: interfaceNode });
        }
      });
    });
    return available;
  }

  /**
   * Returns the interface a binding binds: its own @interface or, for a reusable binding, the @interface of the
   * service whose endpoint applies it (WSDL 2.0 Part 1 section 2.7.1)
   * @param {object} binding the parsed binding
   * @param {Array} services the parsed services
   * @param {object} definitions the parsed description
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {WSDLObject} wsdlObject the object being built, whose log reports an interface that does not resolve,
   *  or that is not named
   * @param {object} applyingService the parsed service whose endpoints apply a binding without an interface;
   *  undefined for the service of the first endpoint that applies it
   * @returns {object} { node }: node undefined when the interface is not defined; undefined when no interface is
   *  named
   */
  getBindingInterface(binding, services, definitions, principalPrefix, wsdlObject, applyingService) {
    const bindingName = getAttributeByName(binding, NAME_TAG),
      reference = getAttributeByName(binding, INTERFACE_TAG),
      consequence = `get requests, each with ${this.isHttpGet(binding, undefined, definitions) ? 'no body' :
        'a placeholder body'} and no examples.`,
      exposed = typeof reference !== 'string' && services && bindingName ? (applyingService ?
        { service: applyingService } :
        this.getServiceAndExpossedInfoByBindingName(bindingName, services, principalPrefix, wsdlObject)) : undefined,
      serviceReference = exposed ? getAttributeByName(exposed.service, INTERFACE_TAG) : undefined,
      serviceName = exposed ? getAttributeByName(exposed.service, NAME_TAG) : undefined;
    if (typeof reference === 'string') {
      return {
        node: this.resolveInterface(reference, [binding, definitions], definitions, principalPrefix, {
          log: wsdlObject.log,
          description: `Binding "${bindingName}" references`,
          details: { binding: bindingName, interface: reference },
          consequence: `Only the operations it lists ${consequence}`
        })
      };
    }
    // Without an interface no operation is known (Part 1 section 2.7.1), so the binding gives no requests.
    if (typeof serviceReference !== 'string') {
      wsdlObject.log.logWarning(INTERFACE_NOT_FOUND, `Binding "${bindingName}" has no interface attribute and ` +
        (exposed ? `service "${serviceName}", whose endpoint applies it, has none either` :
          'no endpoint applies it') + ', so its interface is unknown and no requests were created for it.',
      exposed ? { binding: bindingName, service: serviceName } : { binding: bindingName });
      return undefined;
    }
    return {
      node: this.resolveInterface(serviceReference, [exposed.service, definitions], definitions, principalPrefix, {
        log: wsdlObject.log,
        description: `Service "${serviceName}", which applies binding "${bindingName}" (no interface attribute), ` +
          'references',
        details: { service: serviceName, binding: bindingName, interface: serviceReference },
        consequence: `Only the operations the binding lists ${consequence}`
      })
    };
  }

  /**
   * Returns the binding operations of a binding: the ones it lists, in document order, then one for each other
   * operation available in its interface, which the default binding rules bind (WSDL 2.0 Part 1 section 2.7.1).
   * Operations a client cannot start are left out and reported, and a listed operation that does not resolve is
   * kept and reported. Each one's interface operation is what getAbstractOperationByName returns for it.
   * @param {object} binding the parsed binding
   * @param {Array} explicitOperations the parsed binding operations the binding lists
   * @param {Array} services the parsed services
   * @param {object} parsedXml the parsed xml object from the parser
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {WSDLObject} wsdlObject the object being built, whose log reports what is left out or does not resolve
   * @param {object} applyingService the parsed service whose interface a binding without one takes, see
   *  getBindingInterface
   * @returns {Array} the binding operations; a defaulted one is a new node carrying only @ref
   */
  getEffectiveBindingOperations(binding, explicitOperations, services, parsedXml, principalPrefix, wsdlObject,
    applyingService) {
    const definitions = getNodeByName(parsedXml, principalPrefix, WSDL_ROOT),
      log = wsdlObject.log,
      bindingName = getAttributeByName(binding, NAME_TAG),
      bindingInterface = this.getBindingInterface(binding, services, definitions, principalPrefix, wsdlObject,
        applyingService),
      interfaceNode = bindingInterface ? bindingInterface.node : undefined,
      interfaceName = interfaceNode ? getAttributeByName(interfaceNode, NAME_TAG) : undefined,
      available = this.getAvailableInterfaceOperations(
        this.getInterfaceClosure(interfaceNode, definitions, principalPrefix, log), definitions, principalPrefix),
      interfaceOf = new Map(available.map((entry) => { return [entry.operation, entry.interface]; })),
      namespaceOf = (operation) => { return getComponentNamespace(interfaceOf.get(operation), definitions); },
      bound = new Set(),
      operations = [];
    if (!bindingInterface) {
      return [];
    }
    explicitOperations.forEach((bindingOperation) => {
      const reference = getAttributeByName(bindingOperation, ATTRIBUTE_REF),
        scopeNodes = [bindingOperation, binding, definitions],
        { component, mismatch } = findComponentByQName([...interfaceOf.keys()], reference, scopeNodes, definitions,
          namespaceOf);
      if (mismatch) {
        log.logWarning(QNAME_NAMESPACE_MISMATCH, `Binding "${bindingName}" references operation "${reference}" in ` +
          `namespace "${mismatch.namespace}", but ${getQNameLocal(reference)} is only defined in ` +
          `${formatNamespaces(mismatch.definedIn)}. It was used anyway.`,
        { binding: bindingName, interface: interfaceName, operation: reference });
      }
      if (!component) {
        // A missing interface is reported once, as INTERFACE_NOT_FOUND.
        if (interfaceNode) {
          log.logWarning(INTERFACE_OPERATION_NOT_FOUND, `Binding "${bindingName}" references operation ` +
            `"${reference}", but interface "${interfaceName}" has no such operation, declared or inherited. ` +
            `Interface operations: ${this.listNames(available.map((entry) => { return entry.operation; }))}. ` +
            `The request has ${this.isHttpGet(binding, bindingOperation, definitions) ? 'no body' :
              'a placeholder body'} and no examples.`,
          { binding: bindingName, interface: interfaceName, operation: reference });
        }
        this.interfaceOperations.set(bindingOperation, { reference, scopeNodes });
        operations.push(bindingOperation);
        return;
      }
      // Part 1 section 2.9.1: an interface operation has one binding operation, so the first one listed is used.
      if (bound.has(component)) {
        log.logWarning(DUPLICATE_BINDING_OPERATION, `Binding "${bindingName}" lists operation "${reference}" more ` +
          'than once. Only the first one gets a request.',
        { binding: bindingName, interface: interfaceName, operation: reference });
        return;
      }
      bound.add(component);
      this.interfaceOperations.set(bindingOperation, { operation: component });
      operations.push(bindingOperation);
    });
    if (interfaceNode && available.length === 0 && explicitOperations.length === 0) {
      log.logWarning(INTERFACE_WITHOUT_OPERATIONS, `Interface "${interfaceName}" has no operations, declared or ` +
        `inherited, so binding "${bindingName}" has no requests.`, { binding: bindingName, interface: interfaceName });
    }
    available.filter((entry) => { return !bound.has(entry.operation); }).forEach((entry) => {
      const defaulted = { [PARSER_ATTRIBUTE_NAME_PLACE_HOLDER + ATTRIBUTE_REF]: getAttributeByName(entry.operation,
        NAME_TAG) };
      this.interfaceOperations.set(defaulted, { operation: entry.operation });
      operations.push(defaulted);
    });
    return operations.filter((bindingOperation) => {
      const { operation } = this.interfaceOperations.get(bindingOperation),
        pattern = operation ? getAttributeByName(operation, ATTRIBUTE_PATTERN) || DEFAULT_PATTERN : undefined;
      if (SERVICE_INITIATED_PATTERNS.includes(pattern)) {
        const operationName = getAttributeByName(operation, NAME_TAG),
          declaringInterface = getAttributeByName(interfaceOf.get(operation), NAME_TAG);
        log.logWarning(SERVICE_INITIATED_OPERATION_SKIPPED, `Operation "${operationName}" of interface ` +
          `"${declaringInterface}" has the pattern ${pattern}, which starts with a message from the service, so ` +
          `binding "${bindingName}" has no request for it.`,
        { binding: bindingName, interface: declaringInterface, operation: operationName, pattern });
        return false;
      }
      return true;
    });
  }

  /**
   * Returns the interface that declares an interface operation
   * @param {object} definitions the parsed description
   * @param {string} principalPrefix the principal wsdl prefix
   * @param {object} operation the parsed interface operation
   * @returns {object} the parsed interface, undefined when none declares it
   */
  getInterfaceOfOperation(definitions, principalPrefix, operation) {
    return (getArrayFrom(getNodeByName(definitions, principalPrefix, INTERFACE_TAG)) || []).find((interfaceNode) => {
      return (getArrayFrom(getNodeByName(interfaceNode, principalPrefix, OPERATION_TAG)) || []).includes(operation);
    });
  }

  /**
   * Tells whether a binding operation of an HTTP binding uses GET, whose request has no body
   * @param {object} binding the parsed binding
   * @param {object} bindingOperation the parsed binding operation, undefined for the binding's default
   * @param {object} definitions the parsed description
   * @returns {boolean} true for GET (whttp:method, else whttp:methodDefault; POST without either)
   */
  isHttpGet(binding, bindingOperation, definitions) {
    const scopeNodes = [bindingOperation, binding, definitions],
      getHttpAttribute = (node, localName) => {
        const key = Object.keys(node || {}).find((candidate) => {
          const qName = candidate.slice(PARSER_ATTRIBUTE_NAME_PLACE_HOLDER.length);
          return candidate.startsWith(PARSER_ATTRIBUTE_NAME_PLACE_HOLDER) && qName.includes(XML_NAMESPACE_SEPARATOR) &&
            getQNameLocal(qName) === localName && getQNameNamespace(qName, scopeNodes) === HTTP_NS_URL;
        });
        return key ? node[key] : undefined;
      };
    return getAttributeByName(binding, ATTRIBUTE_TYPE) === HTTP_NS_URL &&
      getHttpVerb(getHttpAttribute(bindingOperation, ATTRIBUTE_METHOD) ||
        getHttpAttribute(binding, ATTRIBUTE_METHOD_DEFAULT)) === GET_METHOD;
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
   * finds the element from the interface operation object
   * @param {object} parsedXML the parsed xml object from the parser
   * @param {object} interfaceOperation interface operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} tag the tag for search of could be input output fault
   * @param {object} tnsNamespace not read
   * @param {string} portTypeInterfaceName not read: the interface is the one that declares interfaceOperation
   * @param {object} bindingContext { binding, log, bindingOperation }: the binding, the log that reports an
   *  undeclared fault element, and the binding operation, whose @ref may not resolve
   * @returns {object} the WSDLObject
   */
  getElementFromPortTypeInterfaceOperation(parsedXML, interfaceOperation, elementsFromWSDL,
    principalPrefix, tag, tnsNamespace, portTypeInterfaceName, bindingContext = {}) {
    const definitions = getNodeByName(parsedXML, principalPrefix, WSDL_ROOT),
      resolved = bindingContext.bindingOperation && this.interfaceOperations.get(bindingContext.bindingOperation),
      interfaceElement = this.getInterfaceOfOperation(definitions, principalPrefix, interfaceOperation);
    // A broken @ref (Part 1 section 2.17) still gives a request, whose body names the missing operation.
    if (resolved && !resolved.operation) {
      return tag === INPUT_TAG && typeof resolved.reference === 'string' ?
        [createMissingRootElement(resolved.reference, resolved.scopeNodes)] : [];
    }
    if (tag === OUTFAULT_TAG) {
      const binding = bindingContext.binding;
      // An outfault may reference a fault of an interface its own interface extends (Part 1 section 2.6.1).
      return this.getElementFromInterfaceOperationFault(this.getInterfaceClosure(interfaceElement, definitions,
        principalPrefix), interfaceOperation, elementsFromWSDL, principalPrefix, tag, {
        definitions,
        // Warnings come with SOAP-mode output, where only SOAP bindings write fault examples.
        log: getAttributeByName(binding, ATTRIBUTE_TYPE) === SOAP_NS_URL ? bindingContext.log : undefined,
        operationName: bindingContext.bindingOperation ?
          this.getBindingOperationName(bindingContext.bindingOperation) : undefined,
        bindingName: getAttributeByName(binding, NAME_TAG)
      });
    }
    return this.getElementFromInterfaceOperationInOut(interfaceOperation, elementsFromWSDL, principalPrefix, tag,
      [interfaceElement, definitions]);
  }

  /**
   * Returns the elements of the wsoap:header blocks of a binding operation input (WSDL 2.0 Part 2 section 5.9)
   * @param {object} parsedXml the content file in javascript object representation
   * @param {object} bindingOperation binding operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} protocolPrefix the prefix of the binding's protocol namespace
   * @param {string} inputTag the tag for search of input
   * @param {string} headerTag the tag for search of header
   * @param {object} tnsNamespace not read: the WSDL 1.1 service takes the tns namespace here
   * @param {object} bindingContext { binding, log }: the binding the operation belongs to and the log that reports a
   *  header element that is not declared
   * @returns {Array} the header elements, carrying mustUnderstand when the block requires it
   */
  getElementFromBindingOperation(parsedXml, bindingOperation, elementsFromWSDL, principalPrefix, protocolPrefix,
    inputTag, headerTag, tnsNamespace, bindingContext = {}) {
    const input = getNodeByName(bindingOperation, principalPrefix, inputTag),
      // whttp:header describes an HTTP header and has no element, so only SOAP header blocks are kept.
      headers = (getArrayFrom(getNodeByName(input, protocolPrefix + XML_NAMESPACE_SEPARATOR, headerTag)) || [])
        .filter((header) => { return typeof getAttributeByName(header, ATTRIBUTE_ELEMENT) === 'string'; });
    return headers.map((header) => {
      const elementName = getAttributeByName(header, ATTRIBUTE_ELEMENT),
        mustUnderstand = String(getAttributeByName(header, ATTRIBUTE_MUST_UNDERSTAND)).trim();
      let element = (Array.isArray(elementsFromWSDL) ? elementsFromWSDL : []).find((candidate) => {
        return candidate.name === getQNameLocal(elementName);
      });
      if (!element) {
        element = createMissingRootElement(elementName,
          [header, input, bindingOperation, getNodeByName(parsedXml, principalPrefix, WSDL_ROOT)]);
        // WSDL 2.0 has no message parts, so the header element itself is what does not resolve.
        if (bindingContext.log) {
          const operationName = this.getBindingOperationName(bindingOperation);
          bindingContext.log.logWarning('ELEMENT_NOT_FOUND', `The element ${element.name} in the header of ` +
            `operation ${operationName} could not be resolved from the schema (${elementName}), so the generated ` +
            'XML contains a placeholder.', { operation: operationName,
            binding: getAttributeByName(bindingContext.binding, NAME_TAG), part: 'header', element: element.name });
        }
      }
      // A copy, as the element is shared with every message that uses it.
      return mustUnderstand === 'true' || mustUnderstand === '1' ? { ...element, mustUnderstand: true } : element;
    });
  }

  /**
   * finds the element from the interface operation object when is called
   * for input or output
   * @param {object} interfaceOperation interface operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} tag the tag for search of could be input output fault
   * @param {Array} outerNodes the parsed interface and description, whose namespace declarations are in scope
   * @returns {object} the WSDLObject
   */
  getElementFromInterfaceOperationInOut(interfaceOperation, elementsFromWSDL, principalPrefix, tag, outerNodes = []) {
    const information = interfaceOperation[principalPrefix + tag];
    let elementName, element,
      elements = [];
    if (information) {
      elementName = getAttributeByName(information, ATTRIBUTE_ELEMENT);
      // #none is a message without content (Part 1 section 2.5.2); #any and #other, which an absent element
      // attribute also means (section 2.5.3), name no schema element to sample.
      if (elementName === undefined || typeof elementName === 'string' && elementName.startsWith('#')) {
        return [createEmptyElement(EMPTY_ELEMENT_BY_DEFAULT)];
      }

      if (Array.isArray(elementsFromWSDL)) {
        element = elementsFromWSDL.find((element) => {
          let fixedName = getQNameLocal(elementName);
          return element.name === fixedName;
        });
      }

      if (element === undefined && elementName) {
        elements.push(createMissingRootElement(elementName, [information, interfaceOperation, ...outerNodes]));
      }
      else if (element === undefined) {
        elements.push(createErrorElement({}, elementName));
      }
      else {
        elements.push(element);
      }
      return elements;
    }
    return [];
  }

  /**
   * Returns the detail elements of the outfaults of an interface operation, one per interface fault it references
   * (WSDL 2.0 Part 1 sections 2.3 and 2.6), in document order
   * @param {Array} interfaces the interface that declares the operation and the ones it extends, in closure order
   * @param {object} interfaceOperation interface operation to find the element
   * @param {object} elementsFromWSDL all the elements of the document
   * @param {string} principalPrefix the principal prefix of the document
   * @param {string} tag the tag for search of could be input output fault
   * @param {object} faultContext { definitions, log, operationName, bindingName }: the parsed description, and the
   *  log that reports a fault or fault element that is not declared, undefined for none
   * @returns {Array} the fault elements; an undeclared fault or element is a placeholder named after it
   */
  getElementFromInterfaceOperationFault(interfaces, interfaceOperation, elementsFromWSDL, principalPrefix, tag,
    faultContext = {}) {
    const { definitions, log, operationName, bindingName } = faultContext,
      closure = [].concat(interfaces),
      interfaceOf = new Map(),
      faults = closure.reduce((all, interfaceElement) => {
        const declared = getArrayFrom(getNodeByName(interfaceElement, principalPrefix, INTERNAL_FAULT_TAG)) || [];
        declared.forEach((fault) => { interfaceOf.set(fault, interfaceElement); });
        return all.concat(declared);
      }, []),
      seen = new Set(),
      elements = [];
    (getArrayFrom(interfaceOperation[principalPrefix + tag]) || []).forEach((reference) => {
      const faultReference = getAttributeByName(reference, ATTRIBUTE_REF),
        scopeNodes = [reference, interfaceOperation, closure[0], definitions],
        { component: foundFault, mismatch } = typeof faultReference === 'string' ?
          findComponentByQName(faults, faultReference, scopeNodes, definitions,
            (fault) => { return getComponentNamespace(interfaceOf.get(fault), definitions); }) :
          {},
        elementName = foundFault ? getAttributeByName(foundFault, ATTRIBUTE_ELEMENT) : undefined,
        interfaceName = getAttributeByName(closure[0], NAME_TAG),
        interfaceOperationName = getAttributeByName(interfaceOperation, NAME_TAG);
      if (log && mismatch) {
        log.logWarning(QNAME_NAMESPACE_MISMATCH, `Operation "${interfaceOperationName}" of interface ` +
          `"${interfaceName}" references fault "${faultReference}" in namespace "${mismatch.namespace}", but ` +
          `${getQNameLocal(faultReference)} is only defined in ${formatNamespaces(mismatch.definedIn)}. It was used ` +
          'anyway.', { interface: interfaceName, operation: interfaceOperationName, fault: faultReference });
      }
      // A broken reference still gives its fault example, as a WSDL 1.1 fault whose message is missing does.
      if (!foundFault && typeof faultReference === 'string' && !seen.has(faultReference)) {
        seen.add(faultReference);
        if (log) {
          log.logWarning(INTERFACE_FAULT_NOT_FOUND, `Operation "${interfaceOperationName}" of interface ` +
            `"${interfaceName}" has an outfault that references fault "${faultReference}", which is not defined. ` +
            `Defined faults: ${this.listNames(faults)}. Its fault example's detail holds a placeholder.`,
          { binding: bindingName, interface: interfaceName, operation: interfaceOperationName,
            fault: faultReference });
        }
        elements.push(createMissingRootElement(faultReference, scopeNodes));
        return;
      }
      // Outfaults with other message labels may reference the same fault, which is still one fault message.
      if (!foundFault || seen.has(foundFault)) {
        return;
      }
      seen.add(foundFault);
      // #any, #none and #other (section 2.3.1), and an absent element (= #other), name no element for the detail.
      if (typeof elementName !== 'string' || elementName.startsWith('#')) {
        return;
      }
      let element = (Array.isArray(elementsFromWSDL) ? elementsFromWSDL : []).find((candidate) => {
        return candidate.name === getQNameLocal(elementName);
      });
      if (!element) {
        element = createMissingRootElement(elementName, [foundFault, interfaceOf.get(foundFault), definitions]);
        if (log) {
          log.logWarning('ELEMENT_NOT_FOUND', `The element ${element.name} in the fault of operation ` +
            `${operationName} could not be resolved from the schema (${elementName}), so the generated XML ` +
            'contains a placeholder.', { operation: operationName, binding: bindingName, part: 'fault',
            element: element.name });
        }
      }
      elements.push(element);
    });
    return elements;
  }

  /**
   * gets the http method for the operation
   * @returns {undefined} notghin
   */
  getMimeContentInfo() {
    return undefined;
  }
}

module.exports = {
  WsdlInformationService20
};
