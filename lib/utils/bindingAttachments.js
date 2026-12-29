const {
    getQNameLocal
  } = require('./XMLParsedUtils'),
  ATTRIBUTE_PREFIX = '@_',
  ROOT_TAGS = ['definitions', 'description'],
  POLICY_TAG = 'Policy',
  POLICY_REFERENCE_TAG = 'PolicyReference',
  MTOM_ASSERTION_TAG = 'OptimizedMimeSerialization',
  MULTIPART_RELATED_TAG = 'multipartRelated',
  MIME_PART_TAG = 'part',
  MIME_CONTENT_TAG = 'content',
  SOAP_BODY_TAG = 'body',
  BINDING_TAG = 'binding',
  // WSDL 1.1 soap:binding transports (also https, which some generators write), and the WSDL 2.0 SOAP 1.2 and
  // SOAP 1.1 (W3C Note) wsoap:protocol values, without a trailing slash.
  HTTP_TRANSPORTS = [
    'http://schemas.xmlsoap.org/soap/http',
    'http://schemas.xmlsoap.org/soap/https',
    'http://www.w3.org/2003/05/soap/bindings/http',
    'http://www.w3.org/2006/01/soap11/bindings/http'
  ];

/**
 * Returns the children of a parsed node whose tag local name matches, whatever prefix the document used
 * @param {object} node parsed xml node
 * @param {string} localName tag name without prefix
 * @returns {Array} matching child nodes
 */
function getChildrenByLocalName(node, localName) {
  if (!node || typeof node !== 'object') {
    return [];
  }
  return Object.keys(node)
    .filter((key) => {
      return !key.startsWith(ATTRIBUTE_PREFIX) && getQNameLocal(key) === localName;
    })
    .reduce((children, key) => {
      return children.concat(Array.isArray(node[key]) ? node[key] : [node[key]]);
    }, []);
}

/**
 * Returns an attribute value matching by local name, so wsu:Id and Id are both found
 * @param {object} node parsed xml node
 * @param {string} localName attribute name without prefix
 * @returns {string|undefined} attribute value
 */
function getAttributeByLocalName(node, localName) {
  if (!node || typeof node !== 'object') {
    return undefined;
  }
  const key = Object.keys(node).find((attributeKey) => {
    return attributeKey.startsWith(ATTRIBUTE_PREFIX) &&
      getQNameLocal(attributeKey.slice(ATTRIBUTE_PREFIX.length)) === localName;
  });
  return key ? node[key] : undefined;
}

/**
 * Whether a parsed node holds an OptimizedMimeSerialization assertion at any depth
 * @param {object} node parsed xml node
 * @returns {boolean} true when the assertion is present
 */
function containsMTOMAssertion(node) {
  if (Array.isArray(node)) {
    return node.some(containsMTOMAssertion);
  }
  if (!node || typeof node !== 'object') {
    return false;
  }
  return Object.keys(node).some((key) => {
    return !key.startsWith(ATTRIBUTE_PREFIX) &&
      (getQNameLocal(key) === MTOM_ASSERTION_TAG || containsMTOMAssertion(node[key]));
  });
}

/**
 * Whether a binding declares MTOM through an inline policy or a PolicyReference to a top level policy
 * @param {object} parsedXml the whole parsed document
 * @param {object} binding the parsed binding node
 * @returns {boolean} true when the binding uses MTOM
 */
function bindingUsesMTOM(parsedXml, binding) {
  if (!parsedXml || !binding || typeof binding !== 'object') {
    return false;
  }
  if (getChildrenByLocalName(binding, POLICY_TAG).some(containsMTOMAssertion)) {
    return true;
  }
  const referencedIds = getChildrenByLocalName(binding, POLICY_REFERENCE_TAG)
      .map((reference) => {
        const uri = getAttributeByLocalName(reference, 'URI');
        return typeof uri === 'string' ? uri.replace(/^#/, '') : undefined;
      })
      .filter(Boolean),
    rootKey = Object.keys(parsedXml).find((key) => {
      return ROOT_TAGS.includes(getQNameLocal(key));
    });
  if (referencedIds.length === 0 || !rootKey) {
    return false;
  }
  return getChildrenByLocalName(parsedXml[rootKey], POLICY_TAG).some((policy) => {
    return referencedIds.includes(getAttributeByLocalName(policy, 'Id')) && containsMTOMAssertion(policy);
  });
}

/**
 * Reads the mime:multipartRelated parts of a binding operation message that are sent as attachments
 * The part holding soap:body is the envelope itself, so it is not an attachment
 * @param {object} bindingOperation the parsed binding operation node
 * @param {string} messageTag local name of the message tag, input or output
 * @returns {Array} attachment parts with format {part: <string>, contentType: <string|undefined>}
 */
function getMultipartRelatedParts(bindingOperation, messageTag) {
  const message = getChildrenByLocalName(bindingOperation, messageTag)[0],
    multipart = getChildrenByLocalName(message, MULTIPART_RELATED_TAG)[0];

  return getChildrenByLocalName(multipart, MIME_PART_TAG)
    .filter((mimePart) => {
      return getChildrenByLocalName(mimePart, SOAP_BODY_TAG).length === 0;
    })
    .map((mimePart) => {
      // A part can offer alternative contents; the first one is the type sent by default.
      const content = getChildrenByLocalName(mimePart, MIME_CONTENT_TAG)[0];
      return {
        part: getAttributeByLocalName(content, 'part'),
        contentType: getAttributeByLocalName(content, 'type')
      };
    })
    .filter((attachmentPart) => {
      return typeof attachmentPart.part === 'string' && attachmentPart.part !== '';
    });
}

/**
 * Returns the SOAP transport of a binding: the transport of its WSDL 1.1 soap:binding or soap12:binding, else its
 * WSDL 2.0 wsoap:protocol
 * @param {object} binding the parsed binding node
 * @returns {string|undefined} the transport URI, undefined when the binding gives none
 */
function getBindingTransport(binding) {
  const soapBinding = getChildrenByLocalName(binding, BINDING_TAG)[0];
  return getAttributeByLocalName(soapBinding, 'transport') || getAttributeByLocalName(binding, 'protocol');
}

/**
 * Whether a SOAP transport is HTTP; a binding without one is taken as HTTP, as many generators omit it
 * @param {string} transport the transport URI
 * @returns {boolean} true for an HTTP transport, in any case and with or without a trailing slash
 */
function isHTTPTransport(transport) {
  if (typeof transport !== 'string' || transport.trim() === '') {
    return true;
  }
  return HTTP_TRANSPORTS.includes(transport.trim().replace(/\/+$/, '').toLowerCase());
}

module.exports = {
  bindingUsesMTOM,
  getBindingTransport,
  isHTTPTransport,
  getMultipartRelatedParts,
  getChildrenByLocalName,
  getAttributeByLocalName
};
