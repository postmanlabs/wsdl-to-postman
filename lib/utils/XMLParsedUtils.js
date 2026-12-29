const XML_NAMESPACE_SEPARATOR = ':',
  PREDEFINED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

/**
 * Gets a node (tag) by prefix and name
 * @param {parentNode} parentNode the xml node to search in for tag
 * @param {prefix} prefix prefix e.g. principal for wsdl root and schema prefix for schemas
 * @param {nodeName} nodeName the tag name we are looking for
 * @returns {object} the parsed object
 */
function getXMLNodeByName(parentNode, prefix, nodeName) {
  if (parentNode) {
    return parentNode[prefix + nodeName];
  }
}

/**
 * Gets an ATTRIBUTE (attr) by name
 * @param {parentNode} parentNode the xml node to search in for tag
 * @param {ATTRIBUTEFilter} ATTRIBUTEFilter the attribute prefix for the parser
 * @param {attName} attName the attribute name we are looking for
 * @returns {object} the parsed object
 */
function getXMLAttributeByName(parentNode, ATTRIBUTEFilter, attName) {
  return parentNode[ATTRIBUTEFilter + attName];
}

/**
 * Gets the prefix of the qualified name
 * @param {string} qName the qName to get the prefix from
 * @returns {string} the prefix
 */
function getQNamePrefix(qName) {
  if (typeof qName !== 'string') {
    return '';
  }
  let xmlNamespaceSeparatorIndex = qName.indexOf(XML_NAMESPACE_SEPARATOR),
    qualName = xmlNamespaceSeparatorIndex < 0 ? ['', qName] : qName.split(XML_NAMESPACE_SEPARATOR);
  return qualName[0];
}

/**
 * Gets the local of the qualified name
 * @param {string} qName the qName to get the local from
 * @returns {string} the local
 */
function getQNameLocal(qName) {
  if (typeof qName !== 'string') {
    return '';
  }
  let xmlNamespaceSeparatorIndex = qName.indexOf(XML_NAMESPACE_SEPARATOR),
    qualName = xmlNamespaceSeparatorIndex < 0 ? ['', qName] : qName.split(XML_NAMESPACE_SEPARATOR);
  return qualName[1];
}

/**
 * Gets prefix filter of the qname
 * @param {string} qName the qName to get the local from
 * @returns {string} the prefix filter
 */
function getQNamePrefixFilter(qName) {
  return qName.substring(0, qName.indexOf(XML_NAMESPACE_SEPARATOR) + 1);
}

/**
 * Decodes an attribute value the parser kept as written: its line ends and literal whitespace characters are
 * normalised (XML 1.0 sections 2.11 and 3.3.3), then the predefined entities and character references are replaced in
 * one pass, so that '&amp;lt;' stays '&lt;'. The parser has already trimmed the value.
 * @param {*} value the attribute value as parsed
 * @returns {string} the value, with a reference to an entity a DTD declares left as written
 */
function decodeAttributeValue(value) {
  return String(value).replace(/\r\n?/g, '\n').replace(/[\t\n]/g, ' ')
    .replace(/&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g, (reference, name) => {
      if (!name.startsWith('#')) {
        return PREDEFINED_ENTITIES[name];
      }
      const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code <= 0x10FFFF ? String.fromCodePoint(code) : reference;
    });
}

/**
 * Tells whether two namespaces are the same. The WSDL keeps a namespace's references as written and libxml2 writes
 * '&' as '&#38;', so both are decoded.
 * @param {string} namespace a namespace
 * @param {string} other another namespace
 * @returns {boolean} true when both are equal
 */
function isSameNamespace(namespace, other) {
  return decodeAttributeValue(namespace) === decodeAttributeValue(other);
}

module.exports = {
  decodeAttributeValue,
  isSameNamespace,
  getXMLNodeByName,
  getXMLAttributeByName,
  getQNamePrefix,
  getQNameLocal,
  getQNamePrefixFilter,
  XML_NAMESPACE_SEPARATOR
};
