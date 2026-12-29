const
  _ = require('lodash'),
  WsdlObject = require('./WSDLObject').WsdlObject,
  Operation = require('./WSDLObject').Operation,
  UserError = require('./UserError'),
  {
    getPrincipalPrefix,
    getNamespaceByURL,
    getNamespaceByKey,
    getTnsNamespace,
    getAllNamespaces,
    getServices,
    getBindings,
    getElementsFromWSDL,
    getSchemaNamespace,
    getAttributeByName,
    getNodeByName,
    getBindingOperation,
    assignSecurity,
    getWSDLDocumentation,
    getServiceDocumentation
  } = require('./WsdlParserCommon'),
  {
    getLastSegmentURL
  } = require('../lib/utils/textUtils'),
  {
    decodeFromXML
  } = require('./utils/urlUtils'),
  {
    bindingUsesMTOM,
    getMultipartRelatedParts
  } = require('./utils/bindingAttachments'),
  {
    getEffectiveStyle,
    getSoapBodyInfo,
    getHeaderPartNames,
    getMessageParts,
    getSoapFaultsInfo,
    getBodyPartNames
  } = require('./utils/soapBindingMessage'),
  { reportUnresolvedParts } = require('./utils/SchemaBuilderXSD'),
  {
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL
  } = require('./constants/processConstants'),
  WSDL11_ROOT = 'definitions';

class WsdlParser {

  constructor(informationService) {
    this.informationService = informationService;
  }

  /**
   * Creates a WSDLObject
   * that represents the information of a WSDL object and that is
   * required to create a Postman collection
   * @param {object} parsedXml the already parsed to object xml
   * @param {Array} loadedImports { namespace, location } of the wsdl:import elements merged into parsedXml
   * @returns {object} the WSDLObject
   */
  getWsdlObject(parsedXml, loadedImports = []) {
    if (!parsedXml) {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    let wsdlObject = new WsdlObject();
    wsdlObject = this.assignNamespaces(wsdlObject, parsedXml);
    wsdlObject = this.assignOperations(wsdlObject, parsedXml, loadedImports);
    wsdlObject = this.assignSecurity(wsdlObject, parsedXml);
    wsdlObject = this.assignDocumentation(wsdlObject, parsedXml);
    wsdlObject.xmlParsed = parsedXml;
    wsdlObject.version = this.informationService.version;
    return wsdlObject;
  }

  /**
   * Reads the parsedXML object, look for the namespaces
   * build the objects and assign to the WSDLObject
   * creates new object of the entry
   * @param {WsdlObject} wsdlObject the object to populate
   * @param {object} parsedXml the content file in javascript object representation
   * @returns {object} the WSDLObject
   */
  assignNamespaces(wsdlObject, parsedXml) {
    let newWsdlObject = {
      ...wsdlObject
    };
    const allNameSpaces = getAllNamespaces(parsedXml, this.informationService.RootTagName),
      wsdlNamespace = getNamespaceByURL(parsedXml, this.informationService.WSDLNamespaceURL,
        this.informationService.RootTagName),
      soapNamespace = getNamespaceByURL(parsedXml, this.informationService.SOAPNamesapceURL,
        this.informationService.RootTagName) ||
        getNamespaceByKey(parsedXml, this.informationService.SOAPNamespaceKey, this.informationService.RootTagName),
      soap12Namespace = getNamespaceByURL(parsedXml, this.informationService.SOAP12NamesapceURL,
        this.informationService.RootTagName),
      targetNamespace = getNamespaceByKey(parsedXml, this.informationService.TargetNamespaceKey,
        this.informationService.RootTagName),
      tnsNamespace = getTnsNamespace(parsedXml, this.informationService.THISNamespaceKey,
        targetNamespace, allNameSpaces, this.informationService.RootTagName),
      { globalSchemaNamespace, localSchemaNamespaces } = getSchemaNamespace(parsedXml,
        this.informationService.RootTagName, tnsNamespace),
      HTTPNamespace = getNamespaceByURL(parsedXml, this.informationService.HTTPNamespaceURL,
        this.informationService.RootTagName) ||
        getNamespaceByKey(parsedXml, this.informationService.HTTPNamespaceKey, this.informationService.RootTagName),
      securityPolicyNamespace = getNamespaceByURL(parsedXml, this.informationService.XMLPolicyURL,
        this.informationService.RootTagName);

    newWsdlObject.targetNamespace = targetNamespace;
    newWsdlObject.wsdlNamespace = wsdlNamespace;
    newWsdlObject.SOAPNamespace = soapNamespace;
    newWsdlObject.SOAP12Namespace = soap12Namespace;
    newWsdlObject.SOAP12Namespace = soap12Namespace;
    newWsdlObject.schemaNamespace = globalSchemaNamespace;
    newWsdlObject.localSchemaNamespaces = localSchemaNamespaces;
    newWsdlObject.tnsNamespace = tnsNamespace;
    newWsdlObject.allNameSpaces = allNameSpaces;
    newWsdlObject.HTTPNamespace = HTTPNamespace;
    newWsdlObject.securityPolicyNamespace = securityPolicyNamespace;

    return newWsdlObject;
  }

  /**
  * Assigns wsdl security to the wsdl object
  * @param {WsdlObject} wsdlObject the object to populate
  * @param {object} parsedXml the content file in javascript object representation
  * @returns {object} the WSDLObject
  */
  assignSecurity(wsdlObject, parsedXml) {
    return assignSecurity(wsdlObject, parsedXml, this.informationService.RootTagName);
  }

  /**
   * Assigns wsdl documentation to the wsdl object
   * @param {WsdlObject} wsdlObject the object to populate
   * @param {object} parsedXml the content file in javascript object representation
   * @returns {object} the WSDLObject
   */
  assignDocumentation(wsdlObject, parsedXml) {
    let newWsdlObject = { ...wsdlObject },
      neWSDLDocumentation = getWSDLDocumentation(parsedXml, this.informationService.RootTagName, newWsdlObject);
    if (neWSDLDocumentation === '') {
      let serviceInfo = this.getServicesAndDocumentation(parsedXml);
      if (serviceInfo && serviceInfo.length === 1) {
        this.name = serviceInfo[0].name;
        neWSDLDocumentation = serviceInfo[0].description;
      }
    }
    newWsdlObject.documentation = neWSDLDocumentation;
    return newWsdlObject;
  }

  /**
   * Reads the parsedXML object, look for the operations
   * every operation will map to a PostmanCollection request
   * build the objects and assign to the WSDLObject
   * creates new object of the entry
   * @param {WsdlObject} wsdlObject the object to populate
   * @param {object} parsedXml the content file in javascript object representation
   * @param {Array} loadedImports { namespace, location } of the wsdl:import elements merged into parsedXml
   * @returns {object} the WSDLObject
   */
  assignOperations(wsdlObject, parsedXml, loadedImports = []) {
    let newWsdlObject = { ...wsdlObject },
      wsdlOperations = [];
    const principalPrefix = getPrincipalPrefix(parsedXml, this.informationService.RootTagName),
      services = getServices(parsedXml, this.informationService.RootTagName),
      bindings = getBindings(parsedXml, this.informationService.RootTagName, wsdlObject),
      elements = getElementsFromWSDL(parsedXml, principalPrefix, this.informationService.RootTagName,
        wsdlObject);

    // wsdl:binding and wsdl:service are optional (WSDL 1.1 section 2.1), but requests come from bindings.
    if (bindings.length === 0) {
      newWsdlObject.log.logWarning('NO_BINDINGS', 'The WSDL defines no wsdl:binding, so no requests were created. ' +
        'Requests are generated from the operations of a wsdl:binding (and the wsdl:portType it binds).');
    }
    else if (!services) {
      newWsdlObject.log.logWarning('NO_SERVICE', 'The WSDL defines no wsdl:service, so no endpoint address is ' +
        'known. Requests use a <binding name>BaseUrl variable, which must be filled in.');
    }
    // WSDL 2.0 endpoints are not checked here.
    if (typeof this.informationService.validatePortBindings === 'function') {
      this.informationService.validatePortBindings(services, bindings, principalPrefix, { log: newWsdlObject.log,
        definitions: getNodeByName(parsedXml, principalPrefix, this.informationService.RootTagName), loadedImports });
    }
    bindings.forEach((binding) => {
      const bindingTagInfo =
        this.informationService.getBindingInfoFromBindingTag(binding,
          newWsdlObject.SOAPNamespace,
          newWsdlObject.SOAP12Namespace,
          newWsdlObject.HTTPNamespace,
          newWsdlObject.allNameSpaces,
          newWsdlObject.log),
        usesMTOM = bindingUsesMTOM(parsedXml, binding),

        portTypeInterfaceName = this.informationService.getAbstractDefinitionName(binding, newWsdlObject.tnsNamespace),
        bindingContext = { binding, log: newWsdlObject.log, loadedImports };
      let bindingOperations = getBindingOperation(binding, principalPrefix, newWsdlObject);
      // WSDL 2.0 binds every interface operation, also the ones the binding does not list (Part 1 section 2.7.1).
      if (typeof this.informationService.getEffectiveBindingOperations === 'function') {
        bindingOperations = this.informationService.getEffectiveBindingOperations(binding, bindingOperations,
          services, parsedXml, principalPrefix, newWsdlObject);
      }

      bindingOperations.forEach((bindingOperation) => {
        let wsdlOperation = new Operation(),
          servicePort,
          service,
          portTypeInterfaceOperation,
          serviceAndPort,
          operationDocumentation,
          bindingOperationName =
            this.informationService.getBindingOperationName(bindingOperation, newWsdlObject.tnsNamespace);
        const operationContext = { ...bindingContext, bindingOperation };

        serviceAndPort = this.informationService.getServiceAndExpossedInfoByBindingName(
          getAttributeByName(binding, this.informationService.NameTag),
          services, principalPrefix, newWsdlObject,
          { binding, definitions: getNodeByName(parsedXml, principalPrefix, this.informationService.RootTagName) }
        );
        service = serviceAndPort ? serviceAndPort.service : undefined;
        servicePort = serviceAndPort ? serviceAndPort.port : undefined;
        wsdlOperation.name = bindingOperationName;
        portTypeInterfaceOperation =
          this.informationService.getAbstractOperationByName(
            portTypeInterfaceName,
            wsdlOperation.name,
            parsedXml, principalPrefix,
            operationContext
          );
        operationDocumentation = this.informationService.getOperationDocumentation(
          portTypeInterfaceOperation,
          principalPrefix
        );

        wsdlOperation.serviceDescription = getServiceDocumentation(service, principalPrefix);
        wsdlOperation.method = bindingTagInfo.verb ? bindingTagInfo.verb :
          this.informationService.getOperationHttpMethod(bindingOperation, newWsdlObject.HTTPNamespace);
        wsdlOperation.protocol = bindingTagInfo.protocol;
        wsdlOperation.portName = this.informationService.getPortName(servicePort);
        wsdlOperation.bindingName = bindingTagInfo.bindingName;
        wsdlOperation.serviceName = this.informationService.getServiceName(service);
        wsdlOperation.description = operationDocumentation;

        if (this.informationService.RootTagName === WSDL11_ROOT &&
          (bindingTagInfo.protocol === SOAP_PROTOCOL || bindingTagInfo.protocol === SOAP12_PROTOCOL)) {
          wsdlOperation.style = getEffectiveStyle(binding, bindingOperation);
          wsdlOperation.inputSoapBody = getSoapBodyInfo(bindingOperation, this.informationService.InputTagName);
          wsdlOperation.outputSoapBody = getSoapBodyInfo(bindingOperation, this.informationService.OutputTagName);
          wsdlOperation.soapFaults = getSoapFaultsInfo(portTypeInterfaceOperation, bindingOperation);
          wsdlOperation.inputParts = getMessageParts(parsedXml, portTypeInterfaceOperation,
            this.informationService.InputTagName);
          wsdlOperation.outputParts = getMessageParts(parsedXml, portTypeInterfaceOperation,
            this.informationService.OutputTagName);
          wsdlOperation.inputHeaderParts = getHeaderPartNames(portTypeInterfaceOperation, bindingOperation,
            this.informationService.InputTagName, parsedXml, binding);
          wsdlOperation.outputHeaderParts = getHeaderPartNames(portTypeInterfaceOperation, bindingOperation,
            this.informationService.OutputTagName, parsedXml, binding);
          wsdlOperation.outputHeader = this.informationService.getElementFromBindingOperation(parsedXml,
            bindingOperation, elements, principalPrefix, bindingTagInfo.protocolPrefix,
            this.informationService.OutputTagName, this.informationService.HeaderTagName, newWsdlObject.tnsNamespace,
            bindingContext);
          wsdlOperation.headerFaults = this.informationService.getHeaderFaultsFromBindingOperation(parsedXml,
            bindingOperation, elements, principalPrefix, bindingTagInfo.protocolPrefix, newWsdlObject.tnsNamespace,
            bindingContext);
        }
        else {
          wsdlOperation.style = this.informationService.getStyleFromBindingOperation(
            bindingOperation,
            bindingTagInfo
          );
        }

        wsdlOperation.soapAction = this.informationService.getSOAPActionFromBindingOperation(
          bindingOperation,
          bindingTagInfo
        );
        wsdlOperation.soapActionSegment = getLastSegmentURL(wsdlOperation.soapAction);
        wsdlOperation.input = this.informationService.getElementFromPortTypeInterfaceOperation(
          parsedXml,
          portTypeInterfaceOperation,
          elements,
          principalPrefix,
          this.informationService.InputTagName,
          newWsdlObject.tnsNamespace,
          portTypeInterfaceName,
          operationContext
        );
        wsdlOperation.header = this.informationService.getElementFromBindingOperation(
          parsedXml,
          bindingOperation,
          elements,
          principalPrefix,
          bindingTagInfo.protocolPrefix,
          this.informationService.InputTagName,
          this.informationService.HeaderTagName,
          newWsdlObject.tnsNamespace,
          bindingContext
        );
        wsdlOperation.output = this.informationService.getElementFromPortTypeInterfaceOperation(
          parsedXml,
          portTypeInterfaceOperation,
          elements,
          principalPrefix,
          this.informationService.OutputTagName,
          newWsdlObject.tnsNamespace,
          portTypeInterfaceName,
          operationContext
        );
        wsdlOperation.fault = this.informationService.getElementFromPortTypeInterfaceOperation(
          parsedXml,
          portTypeInterfaceOperation,
          elements,
          principalPrefix,
          this.informationService.FaultTagName,
          newWsdlObject.tnsNamespace,
          portTypeInterfaceName,
          operationContext
        );
        wsdlOperation.xpathInfo = this.informationService.getOperationxPathInfo(
          bindingTagInfo.bindingName,
          wsdlOperation.name,
          _.get(wsdlObject, 'wsdlNamespace.url'),
          wsdlObject.tnsNamespace
        );
        wsdlOperation.mimeContentInput = this.informationService.getMimeContentInfo(bindingOperation,
          principalPrefix, this.informationService.InputTagName);
        wsdlOperation.mimeContentOutput = this.informationService.getMimeContentInfo(bindingOperation,
          principalPrefix, this.informationService.OutputTagName);
        wsdlOperation.attachmentParts = getMultipartRelatedParts(bindingOperation,
          this.informationService.InputTagName);
        wsdlOperation.outputAttachmentParts = getMultipartRelatedParts(bindingOperation,
          this.informationService.OutputTagName);
        wsdlOperation.usesMTOM = usesMTOM;
        wsdlOperation.url = this.informationService.getServiceURL(servicePort, bindingOperation, bindingTagInfo,
          decodeFromXML, wsdlOperation.mimeContentInput, wsdlOperation.input[0]);
        this.reportUnresolvedParts(wsdlOperation, newWsdlObject.log);

        wsdlOperations.push(wsdlOperation);
      });
    });
    this.assignUnknownEndpoints(wsdlOperations, newWsdlObject.log, Boolean(services));
    newWsdlObject.operationsArray = wsdlOperations;

    return newWsdlObject;
  }

  /**
   * Gives the SOAP operations that no port (WSDL 2.0: endpoint) exposes a placeholder base URL variable per binding,
   * which the user fills in, and reports each binding without a port (WSDL 1.1 section 2.7 allows one)
   * @param {Array} operations the WSDL operations
   * @param {Log} log the log
   * @param {boolean} hasServices false when the definition has no service, which NO_SERVICE reports instead
   * @returns {undefined} nothing
   */
  assignUnknownEndpoints(operations, log, hasServices) {
    const portTag = this.informationService.RootTagName === WSDL11_ROOT ? 'wsdl:port' : 'wsdl:endpoint',
      usedKeys = new Set(operations.filter((operation) => { return operation.url; }).map((operation) => {
        return `${operation.portName}BaseUrl`;
      })),
      keys = new Map();
    operations.filter((operation) => { return !operation.url && operation.bindingName; }).forEach((operation) => {
      const isSOAP = operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL,
        bindingName = operation.bindingName;
      if (isSOAP && !keys.has(bindingName)) {
        let key = `${bindingName}BaseUrl`;
        // A port's variable can have that name, e.g. a port named after another binding.
        for (let index = 2; usedKeys.has(key); index++) {
          key = `${bindingName}BaseUrl${index}`;
        }
        usedKeys.add(key);
        keys.set(bindingName, key);
      }
      if (isSOAP) {
        operation.urlPlaceholder = keys.get(bindingName);
      }
      if (hasServices) {
        log.logWarning('BINDING_WITHOUT_PORT', `Binding "${bindingName}" is not referenced by any ${portTag}, so ` +
          'its endpoint address is unknown. ' + (isSOAP ? `Its requests use the {{${keys.get(bindingName)}}} ` +
          'variable, which must be filled in.' : 'Its requests have no URL.'), { binding: bindingName });
      }
    });
  }

  /**
   * Reports the message parts that do not resolve among those the operation writes: the Body parts the binding
   * selects (WSDL 1.1 section 3.5) and the fault parts; soap:header parts are reported where they are read
   * @param {Operation} operation the WSDL operation, with its binding information
   * @param {Log} log the log
   * @returns {undefined} nothing
   */
  reportUnresolvedParts(operation, log) {
    const isSOAP = operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL;
    [true, false].forEach((isInput) => {
      const messages = isInput ? operation.input : operation.output;
      reportUnresolvedParts(Array.isArray(messages) ? messages[0] : undefined, log,
        isSOAP ? getBodyPartNames(operation, isInput) : undefined, isSOAP);
    });
    (Array.isArray(operation.fault) ? operation.fault : []).forEach((fault) => {
      reportUnresolvedParts(fault, log, undefined, isSOAP);
    });
  }

  /**
   * Reads the parsedXML object, look for the services and return the information
   * @param {object} parsedXml the content file in javascript object representation
   * @returns {Array} services with name and description
   */
  getServicesAndDocumentation(parsedXml) {
    const informationService = this.informationService,
      principalPrefix = getPrincipalPrefix(parsedXml, this.informationService.RootTagName);

    let services = getServices(parsedXml, this.informationService.RootTagName);
    if (services) {
      let result = services.map((service) => {
        let name = getAttributeByName(service, informationService.NameTag),
          serviceDescription = getServiceDocumentation(service, principalPrefix);
        return {
          name: name,
          description: serviceDescription
        };
      });
      return result;
    }
    return [];
  }

}

module.exports = {
  WsdlParser
};
