const DOC_HAS_NO_SERVICE_MESSAGE = 'Could not found services in document the items URL could not be determined.',
  DOC_HAS_NO_BINDINGS_MESSAGE = 'The specified document has no bindings or operations, the items were not created.',
  DOC_HAS_NO_BINDINGS_OPERATIONS_MESSAGE = 'The specified document has no operations, the items were not created.',
  DOC_HAS_NO_SERVICE_PORT_MESSAGE_1 = 'The port with binding ',
  DOC_HAS_NO_SERVICE_PORT_MESSAGE_2 = ' could not be found. The request URL could not be determined.',
  ELEMENT_NOT_FOUND = 'The element or type could not be found',
  MULTIPLE_ROOT_FILES = 'Provided multi-file WSDL definition contains multiple root files.',
  NOT_WSDL_IN_FOLDER = 'Provided data doesn\'t contain any WSDL definition.',
  WSDL_DIFF_VERSION = 'All provided WSDL definitions must be the same version.',
  MISSING_XML_PARSER = 'XMLParser should be proportionated.',
  MISSING_ROOT_FILE = 'Provided multi-file WSDL definition doesn\'t contain any root file. The root file is ' +
    'the WSDL that defines a wsdl:service; when no file defines one, provide only the WSDL whose bindings ' +
    'should become requests.',
  MISSING_ROOT_FILE_SEVERAL_SERVICES = 'Provided multi-file WSDL definition doesn\'t contain any root file. ' +
    'Several WSDLs define a wsdl:service and none of them imports the others; provide the root WSDL, which imports ' +
    'the others, with the files it imports.';

module.exports = {
  DOC_HAS_NO_SERVICE_MESSAGE,
  DOC_HAS_NO_BINDINGS_MESSAGE,
  DOC_HAS_NO_BINDINGS_OPERATIONS_MESSAGE,
  DOC_HAS_NO_SERVICE_PORT_MESSAGE_1,
  DOC_HAS_NO_SERVICE_PORT_MESSAGE_2,
  ELEMENT_NOT_FOUND,
  MULTIPLE_ROOT_FILES,
  NOT_WSDL_IN_FOLDER,
  WSDL_DIFF_VERSION,
  MISSING_XML_PARSER,
  MISSING_ROOT_FILE,
  MISSING_ROOT_FILE_SEVERAL_SERVICES
};
