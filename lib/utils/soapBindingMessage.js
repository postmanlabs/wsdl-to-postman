const {
    getChildrenByLocalName,
    getAttributeByLocalName
  } = require('./bindingAttachments'),
  { getQNamePrefix, getQNameLocal } = require('./XMLParsedUtils'),
  { generatePrefixedElementName, getQNameNamespace } = require('./WSDLElementUtils'),
  { ANONIMOUS } = require('./SchemaBuilderXSD'),
  { findComponentByQName, getPortTypeOfOperation } = require('./componentNamespaces'),
  {
    SOAP_PROTOCOL,
    SOAP12_PROTOCOL,
    ERROR_ELEMENT_IDENTIFIER,
    EMPTY_ELEMENT_BY_DEFAULT,
    BODY_FRAGMENT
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
  HEADER_TAG = 'header',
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
 * Returns the children of the mime:part that holds the soap:body of a mime:multipartRelated input or output
 * @param {object} message the parsed binding operation input or output node
 * @param {string} localName the local name of the children
 * @returns {Array} the child nodes
 */
function getMimeBodyPartChildren(message, localName) {
  return getChildrenByLocalName(getChildrenByLocalName(message, MULTIPART_RELATED_TAG)[0], PART_TAG)
    .filter((mimePart) => { return getChildrenByLocalName(mimePart, BODY_TAG).length > 0; })
    .reduce((children, mimePart) => { return children.concat(getChildrenByLocalName(mimePart, localName)); }, []);
}

/**
 * Returns the soap:header nodes of a binding operation input or output that sit in the mime:part holding its
 * soap:body (WSDL 1.1 section 5.4); the ones written directly in the input or output are not included
 * @param {object} message the parsed binding operation input or output node
 * @returns {Array} the soap:header nodes
 */
function getMimeBodyHeaders(message) {
  return getMimeBodyPartChildren(message, HEADER_TAG);
}

/**
 * Returns the soap:body of an input or output of a binding operation, also when it is inside
 * mime:multipartRelated/mime:part
 * @param {object} bindingOperation the parsed binding operation node
 * @param {string} tag input or output
 * @returns {object} { namespace, use, encodingStyle, parts }, parts undefined when soap:body has no parts attribute
 */
function getSoapBodyInfo(bindingOperation, tag) {
  const message = getChildrenByLocalName(bindingOperation, tag)[0],
    body = getChildrenByLocalName(message, BODY_TAG)[0] || getMimeBodyPartChildren(message, BODY_TAG)[0],
    parts = getAttributeByLocalName(body, 'parts');
  return {
    namespace: getAttributeByLocalName(body, 'namespace'),
    use: getAttributeByLocalName(body, 'use'),
    encodingStyle: getAttributeByLocalName(body, 'encodingStyle'),
    parts: parts === undefined ? undefined : String(parts).split(/\s+/).filter(Boolean)
  };
}

/**
 * Returns the wsdl:message the input, output or fault of a portType operation references
 * @param {object} parsedXml the parsed WSDL 1.1 document
 * @param {object} portTypeOperation the parsed portType operation node
 * @param {string} tag input or output
 * @returns {object} { messageName, message }: the QName as written and the parsed message, undefined when not found
 */
function getPortTypeMessage(parsedXml, portTypeOperation, tag) {
  const reference = getChildrenByLocalName(portTypeOperation, tag)[0],
    messageName = getAttributeByLocalName(reference, 'message'),
    definitions = getChildrenByLocalName(parsedXml, ROOT_TAG)[0],
    scopeNodes = [reference, portTypeOperation, getPortTypeOfOperation(definitions, portTypeOperation), definitions];
  return {
    messageName,
    message: findComponentByQName(getChildrenByLocalName(definitions, MESSAGE_TAG), messageName, scopeNodes,
      definitions).component
  };
}

/**
 * Returns the names of the parts of an input or output message that its binding sends as soap:header blocks
 * @param {object} portTypeOperation the parsed portType operation node
 * @param {object} bindingOperation the parsed binding operation node
 * @param {string} tag input or output
 * @param {object} parsedXml the parsed WSDL 1.1 document
 * @param {object} binding the parsed binding node the operation belongs to
 * @returns {Array} the part names
 */
function getHeaderPartNames(portTypeOperation, bindingOperation, tag, parsedXml, binding) {
  const { messageName, message: bodyMessage } = getPortTypeMessage(parsedXml, portTypeOperation, tag),
    message = getChildrenByLocalName(bindingOperation, tag)[0],
    definitions = getChildrenByLocalName(parsedXml, ROOT_TAG)[0];
  if (messageName === undefined) {
    return [];
  }
  return getChildrenByLocalName(message, HEADER_TAG).concat(getMimeBodyHeaders(message))
    .filter((header) => {
      const headerMessage = getAttributeByLocalName(header, 'message'),
        resolved = headerMessage === undefined ? undefined : findComponentByQName(
          getChildrenByLocalName(definitions, MESSAGE_TAG), headerMessage,
          [header, message, bindingOperation, binding, definitions], definitions).component;
      if (headerMessage === undefined) {
        return false;
      }
      // Messages are resolved as getMessageParts resolves them; an unresolved one is matched by local name.
      return resolved && bodyMessage ? resolved === bodyMessage :
        getQNameLocal(String(headerMessage)) === getQNameLocal(String(messageName));
    })
    .map((header) => { return getAttributeByLocalName(header, 'part'); })
    .filter((part) => { return part !== undefined && part !== ''; })
    .map(String);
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
  const definitions = getChildrenByLocalName(parsedXml, ROOT_TAG)[0],
    { message } = getPortTypeMessage(parsedXml, portTypeOperation, tag);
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
 * Returns the soap:fault of each fault of a portType operation that names a message, in the order of the portType
 * faults
 * @param {object} portTypeOperation the parsed portType operation node
 * @param {object} bindingOperation the parsed binding operation node
 * @returns {Array} [{ use, encodingStyle }], empty objects for faults the binding does not describe
 */
function getSoapFaultsInfo(portTypeOperation, bindingOperation) {
  const bindingFaults = getChildrenByLocalName(bindingOperation, FAULT_TAG);
  // A fault without a message attribute gets no example, so it has no place in operation.fault either.
  return getChildrenByLocalName(portTypeOperation, FAULT_TAG).filter((fault) => {
    const message = getAttributeByLocalName(fault, 'message');
    return message !== undefined && message !== '';
  }).map((fault) => {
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
 * Returns a prefix for an element written around or as the root of others that none of them uses for another
 * namespace, as SOAPBody declares their prefixes on the root
 * @param {Array} elements the elements inside, or the root itself
 * @param {string} preferred the prefix to use when it is free
 * @param {string} namespace the namespace the prefix is for; without it any use of a prefix takes it
 * @returns {string} preferred, else preferred1, preferred2, ...
 */
function getFreePrefix(elements, preferred, namespace) {
  const used = new Set(),
    visited = new Set(),
    pending = [...elements];
  while (pending.length > 0) {
    const element = pending.shift();
    if (!element || typeof element !== 'object' || visited.has(element)) {
      continue;
    }
    visited.add(element);
    if (namespace === undefined || element.namespace !== namespace) {
      used.add(element.nsPrefix);
      used.add(getQNamePrefix(String(element.name).replace(/^@/, '')));
    }
    pending.push(...(Array.isArray(element.children) ? element.children : []));
  }
  let prefix = preferred;
  for (let index = 1; used.has(prefix); index++) {
    prefix = preferred + index;
  }
  return prefix;
}

/**
 * Returns a prefix for an rpc wrapper that no element inside it uses, as SOAPBody declares their prefixes on it
 * @param {Array} accessors the part accessors
 * @returns {string} rpc, else rpc1, rpc2, ...
 */
function getRpcWrapperPrefix(accessors) {
  return getFreePrefix(accessors, RPC_WRAPPER_PREFIX);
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
 * Tells whether a message element is the one built for a message with several parts or a type= part, which holds
 * one child per resolved part
 * @param {Element} root the message element
 * @returns {boolean} true for such a message element
 */
function isMessageWrapper(root) {
  return Boolean(root) && root.type === ANONIMOUS && Array.isArray(root.children);
}

/**
 * Returns the names of the message parts the Body holds (WSDL 1.1 section 3.5), whether or not they resolve: the
 * parts soap:body/@parts names, in that order, else every part except the MIME attachments and the parts the
 * binding sends as soap:header blocks
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @returns {Array} the part names, each once, undefined when the binding does not describe the message parts
 */
function getBodyPartNames(operation, isInput) {
  const parts = isInput ? operation.inputParts : operation.outputParts,
    body = (isInput ? operation.inputSoapBody : operation.outputSoapBody) || {},
    attachments = (isInput ? operation.attachmentParts : operation.outputAttachmentParts) || [],
    attachmentNames = new Set(attachments.map((attachment) => { return attachment.part; })),
    headerNames = new Set((isInput ? operation.inputHeaderParts : operation.outputHeaderParts) || []);
  if (!Array.isArray(parts) || parts.length === 0) {
    return undefined;
  }
  return [...new Set(Array.isArray(body.parts) ? body.parts : parts.map((part) => { return part.name; })
    .filter((name) => { return !attachmentNames.has(name) && !headerNames.has(name); }))];
}

/**
 * Returns the elements of the message parts the Body holds (WSDL 1.1 section 3.5): the parts soap:body/@parts names,
 * in that order, else every part except the MIME attachments and the parts the binding sends as soap:header blocks
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @param {Element} root the message element
 * @returns {Array} the part elements, undefined when the message element does not tell its parts apart
 */
function getBodyPartElements(operation, isInput, root) {
  const parts = isInput ? operation.inputParts : operation.outputParts,
    names = getBodyPartNames(operation, isInput),
    elementsByPart = new Map();
  if (!names) {
    return undefined;
  }
  if (isMessageWrapper(root)) {
    root.children.forEach((child) => {
      if (child.partName !== undefined && !elementsByPart.has(child.partName)) {
        elementsByPart.set(child.partName, child);
      }
    });
  }
  else if (parts.length === 1) {
    elementsByPart.set(parts[0].name, root);
  }
  // A message named like a global element resolves to that element, so its parts cannot be picked out of it.
  if (elementsByPart.size === 0) {
    return undefined;
  }
  return names.filter((name) => { return elementsByPart.has(name); })
    .map((name) => { return elementsByPart.get(name); });
}

/**
 * Tells whether a part element is a type= part of a complex type, whose fields a document style Body holds
 * @param {Element} part the part element
 * @returns {boolean} true for such a part
 */
function isComplexTypePart(part) {
  return part.partKind === 'type' && Boolean(part.isComplex) && Array.isArray(part.children);
}

/**
 * Returns the elements a document style type= part of a complex type writes under Body, in the order and with the
 * copies its sample writes: the type is the schema type of Body itself (WSDL 1.1 section 3.5)
 * @param {Element} part the part element
 * @returns {Array} the child elements, without the attributes, which Body cannot carry
 */
function getTypePartContent(part) {
  const plan = part.childOccurrences,
    occurrences = Array.isArray(plan) ?
      plan.map((index) => { return part.children[index]; }).filter(Boolean) :
      part.children;
  return occurrences.filter((child) => { return !String(child.name).startsWith('@'); }).map((child) => {
    // Written as a root, an unqualified local element would otherwise declare its schema namespace as the default.
    return child.elementFormDefault || !child.namespace ? child : { ...child, namespace: undefined };
  });
}

/**
 * Returns the element a document style Body is built from: its only element, else a BODY_FRAGMENT whose children
 * are written as siblings under Body
 * @param {Array} partElements the elements of the body parts
 * @returns {Element} the element
 */
function getDocumentBodyElement(partElements) {
  const children = partElements.reduce((all, part) => {
    return all.concat(isComplexTypePart(part) ? getTypePartContent(part) : [part]);
  }, []);
  return children.length === 1 ? children[0] : { name: '', type: BODY_FRAGMENT, children };
}

/**
 * Tells whether the message element of an operation's input or first output stands for a message without parts
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @param {Element} root the message element
 * @returns {boolean} true when the message has no parts
 */
function isPartlessMessage(operation, isInput, root) {
  const parts = isInput ? operation.inputParts : operation.outputParts;
  // The parser can miss parts written with another prefix for the WSDL namespace; those are not an empty message.
  return Boolean(root) && root.type === EMPTY_ELEMENT_BY_DEFAULT && !(Array.isArray(parts) && parts.length > 0);
}

/**
 * Returns the element the envelope Body of an operation's input or first output is built from: the rpc wrapper for
 * rpc style, else the body part, or a BODY_FRAGMENT of several or none, and for use="encoded" the same carrying its
 * encodingStyle
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @returns {Element} the root element of the envelope body
 */
function getEnvelopeBodyElement(operation, isInput) {
  const messages = isInput ? operation.input : operation.output,
    root = Array.isArray(messages) ? messages[0] : undefined,
    body = (isInput ? operation.inputSoapBody : operation.outputSoapBody) || {},
    isSOAP = operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL,
    isEmpty = isPartlessMessage(operation, isInput, root),
    encodingStyle = body.encodingStyle || SOAP_ENCODING_NAMESPACE;
  let element,
    partElements;
  // A SOAP message without parts still has a Body (SOAP 1.1 section 4), unlike one on an HTTP binding. Without a
  // reference to name there is no element to write in a wrapper.
  if (!root || root.type === EMPTY_ELEMENT_BY_DEFAULT && (!isEmpty || !isSOAP) ||
    root.type === ERROR_ELEMENT_IDENTIFIER && !root.missingReference) {
    return root;
  }
  if (isSOAP) {
    partElements = isEmpty ? [] : getBodyPartElements(operation, isInput, root);
  }
  if (isSOAP && operation.style === RPC_STYLE) {
    element = buildRpcWrapper(operation.name + (isInput ? '' : RESPONSE_SUFFIX),
      partElements || (isMessageWrapper(root) ? root.children : [root]), body.namespace);
  }
  else {
    element = partElements ? getDocumentBodyElement(partElements) : root;
  }
  if (!isSOAP || body.use !== ENCODED_USE) {
    return element;
  }
  return element.type === BODY_FRAGMENT ?
    { ...element, children: element.children.map((child) => { return { ...child, encodingStyle }; }) } :
    { ...element, encodingStyle };
}

/**
 * Returns what a document style Body of an operation's input or first output holds, in order, as the mappers write
 * it: each body part, a type= part of a complex type standing for its fields
 * @param {Operation} operation the WSDL operation
 * @param {boolean} isInput true for the request, false for the response
 * @returns {Array} [{ element, isTypeContent }], empty for a message without parts, undefined for rpc style, a
 *  non-SOAP binding or a message without an element to write
 */
function getBodyLayout(operation, isInput) {
  const messages = isInput ? operation.input : operation.output,
    root = Array.isArray(messages) ? messages[0] : undefined,
    isSOAP = operation.protocol === SOAP_PROTOCOL || operation.protocol === SOAP12_PROTOCOL;
  if (!isSOAP || operation.style === RPC_STYLE || !root || root.type === EMPTY_ELEMENT_BY_DEFAULT &&
    !isPartlessMessage(operation, isInput, root) || root.type === ERROR_ELEMENT_IDENTIFIER && !root.missingReference) {
    return undefined;
  }
  if (root.type === EMPTY_ELEMENT_BY_DEFAULT) {
    return [];
  }
  return (getBodyPartElements(operation, isInput, root) || [root]).map((element) => {
    return { element, isTypeContent: isComplexTypePart(element) };
  });
}

/**
 * Returns the element a soap:header or soap:headerfault writes as a header block. Header blocks are namespace
 * qualified (SOAP 1.1 section 4.2, SOAP 1.2 Part 1 section 5.2.1), so the accessor of a type= part takes the
 * namespace of the soap:header for use="encoded", else that of its type; an encoded block also carries its
 * encodingStyle, which writes the type labels
 * @param {Element} element the element of the header part
 * @param {object} header the parsed soap:header or soap:headerfault node
 * @returns {Element} the header block, the element itself when the binding changes nothing
 */
function getHeaderBlockElement(element, header) {
  const isEncoded = getAttributeByLocalName(header, 'use') === ENCODED_USE,
    headerNamespace = getAttributeByLocalName(header, 'namespace'),
    type = element ? element.xsdType : undefined,
    encodedNamespace = isEncoded && typeof headerNamespace === 'string' && headerNamespace !== '' ?
      headerNamespace : undefined,
    namespace = encodedNamespace || (type && typeof type.namespace === 'string' ? type.namespace : undefined);
  let block = element;
  if (!element || element.type === EMPTY_ELEMENT_BY_DEFAULT ||
    element.type === ERROR_ELEMENT_IDENTIFIER && !element.missingReference) {
    return element;
  }
  if (element.partKind === 'type' && namespace) {
    const preferred = encodedNamespace ? RPC_WRAPPER_PREFIX : type.prefix || 'ns',
      nsPrefix = getFreePrefix([{ ...element, nsPrefix: undefined, namespace: undefined }], preferred, namespace);
    block = { ...element, name: element.partName, nsPrefix, namespace, elementFormDefault: true };
  }
  return isEncoded ?
    { ...block, encodingStyle: getAttributeByLocalName(header, 'encodingStyle') || SOAP_ENCODING_NAMESPACE } :
    block;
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
  getHeaderPartNames,
  getMimeBodyHeaders,
  getMessageParts,
  getSoapFaultsInfo,
  getEnvelopeBodyElement,
  getBodyPartNames,
  getBodyLayout,
  getTypePartContent,
  getFaultDetailElement,
  getHeaderBlockElement
};
