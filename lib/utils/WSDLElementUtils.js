const IS_COMPLEX = false,
  {
    Element
  } = require('../WSDLObject'),
  {
    ERROR_ELEMENT_IDENTIFIER,
    EMPTY_ELEMENT_BY_DEFAULT
  } = require('../constants/processConstants'),
  {
    getQNamePrefix,
    getQNameLocal
  } = require('./XMLParsedUtils'),
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_';

/**
 * creates a WSDLObject.Element representing an error
 * @param {object} property the property object with error
 * @param {string} name the name the element will receive
 * @returns {[object]} the array of objects
 */
function createErrorElement(property, name) {
  let element = new Element();

  element.children = [];
  element.name = name;
  element.isComplex = IS_COMPLEX;
  element.type = ERROR_ELEMENT_IDENTIFIER;
  element.originalType = property.complexName ? property.complexName.split('/').reverse()[0] : undefined;
  return element;
}

/**
 * Returns the namespace the prefix of a QName is bound to by the innermost declaration in scope
 * @param {string} qName the QName as written in the WSDL
 * @param {Array} scopeNodes the parsed nodes whose namespace declarations are in scope, innermost first
 * @returns {string} the namespace, undefined when the prefix is not declared
 */
function getQNameNamespace(qName, scopeNodes) {
  const prefix = getQNamePrefix(qName),
    declaration = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER + 'xmlns' + (prefix ? ':' + prefix : ''),
    scope = scopeNodes.find((node) => {
      return node && typeof node === 'object' && typeof node[declaration] === 'string';
    });
  return scope ? scope[declaration] : undefined;
}

/**
 * Creates the placeholder for a message element that could not be found, named and qualified like the
 * missing reference
 * @param {string} qName the missing reference as written in the WSDL
 * @param {Array} scopeNodes the parsed nodes whose namespace declarations are in scope, innermost first
 * @returns {object} the placeholder WSDLObject.Element
 */
function createMissingRootElement(qName, scopeNodes) {
  const namespace = getQNameNamespace(qName, scopeNodes),
    element = createErrorElement({}, getQNameLocal(qName));
  element.missingReference = qName;
  // An undeclared prefix cannot be written out, so the placeholder then stays in no namespace.
  if (namespace) {
    element.namespace = namespace;
    element.nsPrefix = getQNamePrefix(qName);
    element.elementFormDefault = true;
  }
  return element;
}

/**
 * creates a WSDLObject.Element representing an error
 * @param {string} name the name the element will receive
 * @returns {[object]} the array of objects
 */
function createEmptyElement(name) {
  let element = new Element();
  element.children = [];
  element.name = name;
  element.isComplex = IS_COMPLEX;
  element.type = EMPTY_ELEMENT_BY_DEFAULT;
  element.originalType = name;
  return element;
}

/**
 * Generates element name with prefix based on `attributeFormDefault` and `elementFormDefault` attributes
 * for the provided element.
 * `attributeFormDefault` and `elementFormDefault` are inherited from the parent schema of corresponding element
 *
 * @param {object} element WSDL element from which the name is to be generated
 * @returns {string} Generated element name with prefix
 */
function generatePrefixedElementName (element) {
  let elementName = element.name,
    prefixedElementName = elementName;

  if (typeof elementName !== 'string') {
    return '';
  }

  if (elementName.startsWith(element.nsPrefix + ':') || elementName.startsWith('@' + element.nsPrefix + ':') ||
    !element.nsPrefix) {
    return elementName;
  }

  if (elementName.startsWith('@') && element.attributeFormDefault) {
    prefixedElementName = '@' + element.nsPrefix + ':' + elementName.slice(1);
  }
  else if (!elementName.startsWith('@') && element.elementFormDefault) {
    prefixedElementName = element.nsPrefix + ':' + elementName;
  }

  return prefixedElementName;
}


module.exports = {
  createErrorElement,
  getQNameNamespace,
  createMissingRootElement,
  createEmptyElement,
  generatePrefixedElementName
};
