const {
    getChildrenByLocalName,
    getAttributeByLocalName
  } = require('./bindingAttachments'),
  { getQNamePrefix, getQNameLocal } = require('./XMLParsedUtils'),
  { generatePrefixedElementName, getQNameNamespace } = require('./WSDLElementUtils'),
  { ANONIMOUS } = require('./SchemaBuilderXSD'),
  {
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL,
    ERROR_ELEMENT_IDENTIFIER,
    EMPTY_ELEMENT_BY_DEFAULT
  } = require('../constants/processConstants'),
  RPC_STYLE = 'rpc',
  DOCUMENT_STYLE = 'document',
  ENCODED_USE = 'encoded',
  SOAP_ENCODING_NAMESPACE = 'http://schemas.xmlsoap.org/soap/encoding/',
  RPC_WRAPPER_PREFIX = 'rpc',
  RESPONSE_SUFFIX = 'Response',
  ROOT_TAG = 'definitions',
  MESSAGE_TAG = 'message',
  PART_TAG = 'part',
  BODY_TAG = 'body',
  FAULT_TAG = 'fault',
  MULTIPART_RELATED_TAG = 'multipartRelated';

/**
 * Returns the style of a WSDL 1.1 SOAP binding operation: soap:operation/@style, else soap:binding/@style,
 * else document (WSDL 1.1 sections 3.3 and 3.4)
 * @param {object} binding the parsed binding node
 * @param {object} bindingOperation the parsed binding operation node
 * @returns {string} rpc or document
 */
function getEffectiveStyle(binding, bindingOperation) {
  const operationStyle = getAttributeByLocalName(getChildrenByLocalName(bindingOperation, 'operation')[0], 'style'),
    bindingStyle = getAttributeByLocalName(getChildrenByLocalName(binding, 'binding')[0], 'style');
  return (operationStyle || bindingStyle) === RPC_STYLE ? RPC_STYLE : DOCUMENT_STYLE;
}

/**
 * Returns the soap:body of an input or output of a binding operation, also when it is inside
 * mime:multipartRelated/mime:part
 * @param {object} bindingOperation the parsed binding operation node
 * @param {string} tag input or output
 * @returns {object} { namespace, use, encodingStyle }
 */
function getSoapBodyInfo(bindingOperation, tag) {
  const message = getChildrenByLocalName(bindingOperation, tag)[0],
    multipartBodies = getChildrenByLocalName(getChildrenByLocalName(message, MULTIPART_RELATED_TAG)[0], PART_TAG)
      .reduce((bodies, mimePart) => { return bodies.concat(getChildrenByLocalName(mimePart, BODY_TAG)); }, []),
    body = getChildrenByLocalName(message, BODY_TAG)[0] || multipartBodies[0];
  return {
    namespace: getAttributeByLocalName(body, 'namespace'),
    use: getAttributeByLocalName(body, 'use'),
    encodingStyle: getAttributeByLocalName(body, 'encodingStyle')
  };
}

/**
 * Returns the parts of the message of a portType operation input or output, in document order, with the namespace
 * of the QName each part names
 * @param {object} parsedXml the parsed WSDL 1.1 document
 * @param {object} portTypeOperation the parsed portType operation node
 * @param {string} tag input or output
 * @returns {Array} [{ name, kind: 'element' or 'type', namespace, local }]
 */
function getMessageParts(parsedXml, portTypeOperation, tag) {
  const messageName = getAttributeByLocalName(getChildrenByLocalName(portTypeOperation, tag)[0], 'message'),
    definitions = getChildrenByLocalName(parsedXml, ROOT_TAG)[0],
    message = getChildrenByLocalName(definitions, MESSAGE_TAG).find((candidate) => {
      return getAttributeByLocalName(candidate, 'name') === getQNameLocal(String(messageName));
    });
  return getChildrenByLocalName(message, PART_TAG).map((part) => {
    const element = getAttributeByLocalName(part, 'element'),
      qName = element || getAttributeByLocalName(part, 'type');
    return {
      name: getAttributeByLocalName(part, 'name'),
      kind: element ? 'element' : 'type',
      namespace: typeof qName === 'string' ? getQNameNamespace(qName, [part, message, definitions]) : undefined,
      local: getQNameLocal(qName)
    };
  });
}

/**
 * Returns the soap:fault of each fault of a portType operation, in the order of the portType faults
 * @param {object} portTypeOperation the parsed portType operation node
 * @param {object} bindingOperation the parsed binding operation node
 * @returns {Array} [{ use, encodingStyle }], empty objects for faults the binding does not describe
 */
function getSoapFaultsInfo(portTypeOperation, bindingOperation) {
  const bindingFaults = getChildrenByLocalName(bindingOperation, FAULT_TAG);
  return getChildrenByLocalName(portTypeOperation, FAULT_TAG).map((fault) => {
    const bindingFault = bindingFaults.find((candidate) => {
        return getAttributeByLocalName(candidate, 'name') === getAttributeByLocalName(fault, 'name');
      }),
      soapFault = getChildrenByLocalName(bindingFault, FAULT_TAG)[0];
    return soapFault ? {
      use: getAttributeByLocalName(soapFault, 'use'),
      encodingStyle: getAttributeByLocalName(soapFault, 'encodingStyle')
    } : {};
  });
}

/**
 * Returns a prefix for an rpc wrapper that no element inside it uses, as SOAPBody declares their prefixes on it
 * @param {Array} accessors the part accessors
 * @returns {string} rpc, else rpc1, rpc2, ...
 */
function getRpcWrapperPrefix(accessors) {
  const used = new Set(),
    visited = new Set(),
    pending = [...accessors];
  while (pending.length > 0) {
    const element = pending.shift();
    if (!element || typeof element !== 'object' || visited.has(element)) {
      continue;
    }
    visited.add(element);
    used.add(element.nsPrefix);
    used.add(getQNamePrefix(String(element.name).replace(/^@/, '')));
    pending.push(...(Array.isArray(element.children) ? element.children : []));
  }
  let prefix = RPC_WRAPPER_PREFIX;
  for (let index = 1; used.has(prefix); index++) {
    prefix = RPC_WRAPPER_PREFIX + index;
  }
  return prefix;
}

/**
 * Builds the rpc wrapper of a message (WSDL 1.1 section 3.5, SOAP 1.1 section 7.1): named after the operation, in
 * the soap:body namespace, with one accessor per part
 * @param {string} localName the operation name, with Response for an output
 * @param {Array} parts the elements of the body parts, in part order
 * @param {string} namespace the soap:body namespace, undefined for an unqualified wrapper
 * @returns {Element} the wrapper
 */
function buildRpcWrapper(localName, parts, namespace) {
  const accessors = parts.map((part) => {
      // A type= part is an accessor named after the part, unqualified (WS-I R2735); its children keep the form of
      // their schema.
      if (part.partKind === 'type') {
        return { ...part, name: part.partName, nsPrefix: undefined, elementFormDefault: undefined,
          namespace: undefined };
      }
      // A global element is qualified even when its schema leaves local elements unqualified.
      return part.nsPrefix && part.namespace && !generatePrefixedElementName(part).startsWith(part.nsPrefix + ':') ?
        { ...part, elementFormDefault: true } : part;
    }),
    prefix = namespace ? getRpcWrapperPrefix(accessors) : undefined;
  return {
    name: prefix ? `${prefix}:${localName}` : localName,
    isRpcWrapper: true,
    nsPrefix: prefix,
    namespace: namespace || '',
    type: ANONIMOUS,
    isComplex: true,
    minOccurs: 1,
    maxOccurs: 1,
    children: accessors
  };
}

/**
 * Returns the element the envelope Body of an operation's input or first output is built from: the rpc wrapper for
 * rpc style, else the message element, and for use="encoded" the same carrying its encodingStyle
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @param {Set} excludedPartNames names of the parts sent outside the envelope (attachments)
 * @returns {Element} the root element of the envelope body
 */
function getEnvelopeBodyElement(operation, isInput, excludedPartNames = new Set()) {
  const messages = isInput ? operation.input : operation.output,
    root = Array.isArray(messages) ? messages[0] : undefined,
    body = (isInput ? operation.inputSoapBody : operation.outputSoapBody) || {},
    isSOAP = operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL,
    isMessageWrapper = root && root.type === ANONIMOUS && Array.isArray(root.children),
    bodyParts = isMessageWrapper ?
      root.children.filter((child) => { return !excludedPartNames.has(child.name); }) :
      [root];
  let element;
  // Without parts, or without a reference to name, there is no element to write in a wrapper.
  if (!root || root.type === EMPTY_ELEMENT_BY_DEFAULT ||
    root.type === ERROR_ELEMENT_IDENTIFIER && !root.missingReference) {
    return root;
  }
  if (isSOAP && operation.style === RPC_STYLE) {
    element = buildRpcWrapper(operation.name + (isInput ? '' : RESPONSE_SUFFIX), bodyParts, body.namespace);
  }
  else if (!isMessageWrapper || excludedPartNames.size === 0) {
    element = root;
  }
  else {
    element = bodyParts.length === 1 ? bodyParts[0] : { ...root, children: bodyParts };
  }
  return isSOAP && body.use === ENCODED_USE ?
    { ...element, encodingStyle: body.encodingStyle || SOAP_ENCODING_NAMESPACE } :
    element;
}

/**
 * Returns the element a fault example writes as its detail, carrying the encodingStyle of a use="encoded" soap:fault
 * @param {Operation} operation the WSDL operation
 * @param {number} index the position of the fault in operation.fault
 * @returns {Element} the fault element
 */
function getFaultDetailElement(operation, index) {
  const fault = operation.fault[index],
    info = Array.isArray(operation.soapFaults) ? operation.soapFaults[index] : undefined;
  if (!fault || !info || info.use !== ENCODED_USE || fault.type === EMPTY_ELEMENT_BY_DEFAULT ||
    fault.type === ERROR_ELEMENT_IDENTIFIER && !fault.missingReference) {
    return fault;
  }
  return { ...fault, encodingStyle: info.encodingStyle || SOAP_ENCODING_NAMESPACE };
}

module.exports = {
  RPC_STYLE,
  getEffectiveStyle,
  getSoapBodyInfo,
  getMessageParts,
  getSoapFaultsInfo,
  getEnvelopeBodyElement,
  getFaultDetailElement
};
