'use strict';
class Log {
  constructor() {
    this.errors = '';
    this.warnings = [];
  }
  logError(errorDescription) {
    this.errors = this.errors + '\n' + errorDescription;
  }

  /**
   * Stores a structured conversion warning, returned to the caller in result.warnings
   * @param {string} code stable warning code
   * @param {string} message human readable explanation
   * @param {object} details names of the WSDL components involved
   * @returns {undefined} nothing
   */
  logWarning(code, message, details = {}) {
    const warning = { code, message, ...details },
      serialized = JSON.stringify(warning);
    // The same broken reference is reached once per binding (e.g. SOAP 1.1 and 1.2), so report it once.
    if (!this.warnings.some((existing) => { return JSON.stringify(existing) === serialized; })) {
      this.warnings.push(warning);
    }
  }
}
class WsdlObject {
  constructor() {
    this.operationsArray = '';
    this.targetNamespace = '';
    this.wsdlNamespace = '';
    this.SOAPNamespace = '';
    this.SOAP12Namespace = '';
    this.HTTPNamespace = '';
    this.schemaNamespace = '';
    this.tnsNamespace = '';
    this.allNameSpaces = '';
    this.fileName = '';
    this.securityPolicyArray = '';
    this.log = new Log();
    this.xmlParsed = '';
    this.version = '';
    this.documentation = '';
    this.localSchemaNamespaces = '';
  }
}

class NameSpace {
  constructor() {
    this.key = '';
    this.url = '';
    this.prefixFilter = '';
    this.isDefault = '';
    this.tnsDefinitionURL = '';
  }
}

class Element {
  constructor() {
    this.children = '';
    this.minOccurs = '';
    this.maxOccurs = '';
    this.name = '';
    this.type = '';
    this.isComplex = '';
    this.namespace = '';
    this.maximum = '';
    this.minimum = '';
    this.maxLength = '';
    this.minLength = '';
    this.pattern = '';
    this.enum = '';
  }
}

class Operation {
  constructor() {
    this.name = '';
    this.description = '';
    this.style = '';
    this.url = '';
    this.input = '';
    this.header = '';
    this.outputHeader = [];
    this.headerFaults = [];
    this.output = '';
    this.fault = '';
    this.portName = '';
    // The folder and base URL variable name: the port name, qualified by its service when other services use it.
    this.portKey = '';
    this.bindingName = '';
    this.serviceName = '';
    this.serviceDescription = '';
    this.method = '';
    this.protocol = '';
    this.xpathInfo = '';
    this.soapActionSegment = '';
    this.soapAction = '';
    this.mimeContentInput = '';
    this.mimeContentOutput = '';
    this.attachmentParts = [];
    this.outputAttachmentParts = [];
    this.usesMTOM = false;
    this.inputSoapBody = '';
    this.outputSoapBody = '';
    this.soapFaults = [];
    this.inputParts = [];
    this.outputParts = [];
    this.inputHeaderParts = [];
    this.outputHeaderParts = [];
    // The collection variable of the base URL the user fills in, when no port gives the address.
    this.urlPlaceholder = undefined;
  }
}
class BindingExtraInformation {
  constructor() {
    this.mimeType = '';
    this.type = '';
    this.part = '';
  }
}

module.exports = {
  WsdlObject: WsdlObject,
  Operation: Operation,
  Element: Element,
  NameSpace: NameSpace,
  Log: Log,
  BindingExtraInformation: BindingExtraInformation
};
