const libxml = require('libxmljs2'),
  { validateMessageWithSchema } = require('../utils/messageWithSchemaValidation'),
  { generatePrefixedElementName } = require('../utils/WSDLElementUtils'),
  { getQNameLocal, isSameNamespace } = require('../utils/XMLParsedUtils'),
  { isPmVariable } = require('../utils/textUtils'),
  INVALID_BODY_REASON_CODE = 'INVALID_BODY',
  INVALID_RESPONSE_BODY_REASON_CODE = 'INVALID_RESPONSE_BODY',
  INVALID_TYPE_REASON_CODE = 'INVALID_TYPE',
  MISSING_IN_REQUEST_REASON_CODE = 'MISSING_IN_REQUEST',
  // The reason the schema-based validation of document bodies gives when the detailed reasons are not asked for.
  INVALID_BODY_DEFAULT_MESSAGE = 'The request body didn\'t match the specified schema',
  GLOBAL_KEY = '//soap:Body',
  XSD_NAMESPACE = 'http://www.w3.org/2001/XMLSchema',
  XSI_NAMESPACE = 'http://www.w3.org/2001/XMLSchema-instance',
  SOAP_ENCODING_NAMESPACE = 'http://schemas.xmlsoap.org/soap/encoding/',
  // Their values name an unparsed entity of the document's DTD or a notation of the schema (XML Schema Part 2
  // sections 3.2.19 and 3.3.11), which an envelope and a lone built-in cannot declare.
  UNCHECKED_BUILT_INS = ['NOTATION', 'ENTITY', 'ENTITIES'],
  ELEMENT_NODE = 'element';

/**
 * Returns the type of a part accessor as a mismatch reason names it, as written in the WSDL, e.g. xsd:dateTime
 * @param {Element} element the generated accessor of a part typed with an XSD built-in
 * @returns {string} the type name
 */
function getBuiltInTypeName(element) {
  const type = element.xsdType || {};
  return `${type.namespace === SOAP_ENCODING_NAMESPACE ? 'soapenc' : 'xsd'}:${type.local || element.builtIn}`;
}

/**
 * Tells whether a text is a value of an XSD built-in, as libxml validates it
 * @param {string} text the value
 * @param {string} builtIn the built-in's local name, e.g. dateTime
 * @returns {boolean} true when valid, or when the built-in cannot be checked
 */
function isBuiltInValue(text, builtIn) {
  return UNCHECKED_BUILT_INS.includes(builtIn) ||
    validateMessageWithSchema(`<value>${String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</value>`,
      `<xs:schema xmlns:xs="${XSD_NAMESPACE}"><xs:element name="value" type="xs:${builtIn}"/></xs:schema>`)
      .length === 0;
}

/**
 * Returns the element children of a parsed node
 * @param {object} node the libxmljs2 node
 * @returns {Array} the element children
 */
function getElementChildren(node) {
  return node.childNodes().filter((child) => { return child.type() === ELEMENT_NODE; });
}

/**
 * Returns the namespace of a parsed element
 * @param {object} node the libxmljs2 element
 * @returns {string} the namespace, '' when unqualified
 */
function getNamespace(node) {
  return node.namespace() ? node.namespace().href() : '';
}

/**
 * Tells whether a parsed element is the accessor of a part
 * @param {object} expected { local, namespace } of the accessor
 * @param {object} node the libxmljs2 element
 * @returns {boolean} true when the names and namespaces are the same
 */
function isAccessor(expected, node) {
  return expected.local === node.name() && isSameNamespace(expected.namespace, getNamespace(node));
}

/**
 * Returns the suggestedFix key of an element of an rpc body, written as the document path writes it: the xpath of
 * the element in the payload whose root is the wrapper, with local names, e.g. //Add/a
 * @param {object} node the libxmljs2 element, the wrapper or one of its descendants
 * @param {object} root the libxmljs2 wrapper
 * @returns {string} the key
 */
function getPayloadKey(node, root) {
  const segments = [];
  for (let current = node; current; current = current === root ? undefined : current.parent()) {
    const sameName = current === root ? [current] : getElementChildren(current.parent()).filter((sibling) => {
      return sibling.name() === current.name();
    });
    // libxml numbers an element in its path only when a sibling shares its name.
    segments.unshift(sameName.length > 1 ? `${current.name()}[${sameName.indexOf(current) + 1}]` : current.name());
  }
  return `//${segments.join('/')}`;
}

/**
 * Returns the first element in the Body of a parsed envelope
 * @param {object} document the libxmljs2 document
 * @returns {object} { soapBody, root } the libxmljs2 elements, undefined when there is none
 */
function getBodyRoot(document) {
  const soapBody = document && document.root() ?
    getElementChildren(document.root()).find((node) => { return node.name() === 'Body'; }) :
    undefined;
  return soapBody && getElementChildren(soapBody)[0] ? { soapBody, root: getElementChildren(soapBody)[0] } :
    undefined;
}

/**
 * Parses an envelope, after the whitespace the schema-based validation of document bodies also tolerates
 * @param {string} body the envelope
 * @returns {object} the libxmljs2 document, undefined when it is not well-formed
 */
function parseEnvelope(body) {
  try {
    return libxml.parseXml(String(body).replace(/^\s+/, ''));
  }
  catch (error) {
    return undefined;
  }
}

/**
 * Validates the body of an rpc operation (WSDL 1.1 section 3.5): the wrapper namespace, one accessor per message
 * part, and the value of each accessor of a part typed with an XSD built-in. The options have the meaning they
 * have for document bodies.
 */
class BodyValidatorRpc {

  /**
   * Validates an rpc body
   * @param {string} body the envelope
   * @param {Element} wrapper the rpc wrapper of the message
   * @param {Operation} operation the WSDL operation
   * @param {boolean} isResponse true for a response body
   * @param {object} options options of the validation process
   * @param {string} expectedBody the envelope the converter generates for the message
   * @param {Array} bodyPartNames the parts the binding puts in the Body, undefined for every part of the message
   * @returns {Array} the mismatches
   */
  validate(body, wrapper, operation, isResponse, options, expectedBody, bodyPartNames) {
    const found = getBodyRoot(parseEnvelope(body)),
      expected = getBodyRoot(parseEnvelope(expectedBody)),
      // Parts sent as soap:header blocks or attachments, or left out by soap:body/@parts, are no accessors.
      parts = ((isResponse ? operation.outputParts : operation.inputParts) || []).filter((part) => {
        return !Array.isArray(bodyPartNames) || bodyPartNames.includes(part.name);
      }),
      problems = found ? this.getProblems(found, wrapper, parts, expected, options) :
        [{ reason: 'The body is not a SOAP envelope with a Body element' }],
      defaultReasonCode = isResponse ? INVALID_RESPONSE_BODY_REASON_CODE : INVALID_BODY_REASON_CODE,
      // As for document bodies, without detailed reasons one mismatch covers the whole body.
      mismatches = options.detailedBlobValidation || problems.length === 0 ? problems :
        [{ reason: INVALID_BODY_DEFAULT_MESSAGE, reasonCode: defaultReasonCode }];
    return mismatches.map((problem) => {
      const mismatch = {
        property: isResponse ? 'RESPONSE_BODY' : 'BODY',
        transactionJsonPath: isResponse ? '$.response.body' : '$.request.body',
        schemaJsonPath: operation.xpathInfo.xpath,
        reasonCode: problem.reasonCode || defaultReasonCode,
        reason: problem.reason
      };
      if (options.suggestAvailableFixes) {
        mismatch.suggestedFix = problem.key ?
          { key: problem.key, actualValue: problem.actualValue, suggestedValue: problem.suggestedValue } :
          { key: GLOBAL_KEY, actualValue: body, suggestedValue: expectedBody };
      }
      return mismatch;
    });
  }

  /**
   * Lists what makes a parsed rpc body differ from its message
   * @param {object} found { soapBody, root } of the body
   * @param {Element} wrapper the rpc wrapper of the message
   * @param {Array} parts the message parts, as the parser records them
   * @param {object} expected { soapBody, root } of the generated body, undefined when there is none
   * @param {object} options options of the validation process
   * @returns {Array} [{ reason, reasonCode, key, actualValue, suggestedValue }], key undefined for the whole body
   */
  getProblems(found, wrapper, parts, expected, options) {
    const { soapBody, root } = found,
      expectedNamespace = wrapper.namespace || '',
      generated = wrapper.children || [],
      written = getElementChildren(root),
      accessors = (Array.isArray(parts) ? parts : []).map((part) => {
        return {
          part,
          local: part.kind === 'element' ? part.local : part.name,
          namespace: part.kind === 'element' ? part.namespace || '' : '',
          element: generated.find((accessor) => { return accessor.partName === part.name; }),
          isGenerated: generated.some((accessor) => {
            return accessor.partName === part.name || !accessor.partName &&
              getQNameLocal(generatePrefixedElementName(accessor)) === part.local;
          })
        };
      }),
      getGenerated = (local) => {
        return expected ? getElementChildren(expected.root).find((node) => { return node.name() === local; }) :
          undefined;
      },
      problems = [];
    if (root.name() !== getQNameLocal(wrapper.name)) {
      problems.push({ reason: `The rpc wrapper must be named ${getQNameLocal(wrapper.name)}, not ${root.name()}` });
    }
    problems.push(...this.getBodySiblingProblems(soapBody, root, wrapper));
    if (!isSameNamespace(getNamespace(root), expectedNamespace)) {
      problems.push({ reason: expectedNamespace ?
        `The rpc wrapper ${root.name()} must be in the soap:body namespace "${expectedNamespace}"` :
        `The rpc wrapper ${root.name()} must be unqualified, as soap:body has no namespace` });
    }
    written.forEach((node) => {
      const accessor = accessors.find((candidate) => { return isAccessor(candidate, node); }),
        value = accessor ? this.getValueToCheck(node, soapBody, wrapper, options) : undefined,
        invalidReason = value ? this.validateBuiltInValue(value, accessor.element, node.name()) : undefined,
        generatedNode = getGenerated(node.name());
      // As for document bodies, an element the schema does not expect is only reported when asked for.
      if (!accessor && options.showMissingInSchemaErrors !== false) {
        problems.push({ reason: `The accessor ${node.name()} is not a part of the message`,
          key: getPayloadKey(root, root), actualValue: written.map(String).join('\n'),
          suggestedValue: written.filter((other) => { return other !== node; }).map(String).join('\n') });
      }
      else if (invalidReason) {
        problems.push({ reason: invalidReason, reasonCode: INVALID_TYPE_REASON_CODE, key: getPayloadKey(node, root),
          actualValue: value.text(), suggestedValue: generatedNode ? generatedNode.text() : undefined });
      }
    });
    // A part the converter leaves out is not expected in a body either.
    accessors.filter((accessor) => { return accessor.isGenerated; }).forEach((accessor) => {
      if (!written.some((node) => { return isAccessor(accessor, node); })) {
        const generatedNode = getGenerated(accessor.local);
        problems.push({ reason: `The part ${accessor.part.name} has no accessor ${accessor.local}`,
          reasonCode: MISSING_IN_REQUEST_REASON_CODE, key: getPayloadKey(root, root), actualValue: '',
          suggestedValue: generatedNode ? generatedNode.toString() : undefined });
      }
    });
    return problems;
  }

  /**
   * Lists the elements next to the wrapper in Body that are not values its accessors refer to, and the references to
   * values Body does not hold. Only an encoded body has such values: multi-reference values reached from the
   * wrapper through href="#id", directly or through another such value (SOAP 1.1 section 5.4.1).
   * @param {object} soapBody the libxmljs2 Body element
   * @param {object} root the libxmljs2 wrapper
   * @param {Element} wrapper the rpc wrapper of the message
   * @returns {Array} [{ reason }]
   */
  getBodySiblingProblems(soapBody, root, wrapper) {
    const siblings = getElementChildren(soapBody).slice(1),
      byId = new Map(siblings.filter((node) => { return node.attr('id'); }).map((node) => {
        return [node.attr('id').value(), node];
      })),
      referenced = new Set(),
      pending = wrapper.encodingStyle ? [root] : [],
      problems = [];
    while (pending.length > 0) {
      pending.shift().find('descendant-or-self::*/@href').forEach((attribute) => {
        const href = attribute.value(),
          target = href.startsWith('#') ? byId.get(href.slice(1)) : undefined;
        if (href.startsWith('#') && !target) {
          problems.push({ reason: `The reference ${href} names no element of the Body` });
        }
        if (target && !referenced.has(target)) {
          referenced.add(target);
          pending.push(target);
        }
      });
    }
    siblings.filter((node) => { return !referenced.has(node); }).forEach((node) => {
      problems.push({ reason: `The Body must hold only the rpc wrapper ${getQNameLocal(wrapper.name)} and the values ` +
        `it refers to, not also ${node.name()}` });
    });
    return problems;
  }

  /**
   * Returns the element holding the value of an accessor. In an encoded body an accessor can be nil or refer to a
   * multi-reference value (SOAP 1.1 sections 5.4.1 and 5.4.2).
   * @param {object} node the libxmljs2 accessor
   * @param {object} soapBody the libxmljs2 Body element
   * @param {Element} wrapper the rpc wrapper of the message
   * @param {object} options options of the validation process
   * @returns {object} the libxmljs2 element, undefined when there is no value to check
   */
  getValueToCheck(node, soapBody, wrapper, options) {
    let value = node;
    if (wrapper.encodingStyle) {
      const nil = node.attr('nil') && node.attr('nil').namespace() &&
          node.attr('nil').namespace().href() === XSI_NAMESPACE ? node.attr('nil').value() : undefined,
        href = node.attr('href') ? node.attr('href').value() : undefined;
      if (nil === 'true' || nil === '1') {
        return undefined;
      }
      if (typeof href === 'string' && href.startsWith('#')) {
        value = getElementChildren(soapBody).find((candidate) => {
          return candidate.attr('id') && candidate.attr('id').value() === href.slice(1);
        });
      }
    }
    if (!value || options.ignoreUnresolvedVariables && isPmVariable(value.text().trim())) {
      return undefined;
    }
    return value;
  }

  /**
   * Validates the value of an accessor of a part typed with an XSD built-in, or with the SOAP encoding type that
   * stands for one, as the converter samples it. A named type's accessor is unqualified while its fields keep their
   * schema form, which the schema-based validation of message roots cannot express, so its content is not validated.
   * @param {object} value the libxmljs2 element holding the value
   * @param {Element} element the generated accessor of the part, undefined when the converter leaves it out
   * @param {string} name the accessor name
   * @returns {string} the reason of a mismatch, undefined when the value is valid or not checked
   */
  validateBuiltInValue(value, element, name) {
    const builtIn = element ? element.builtIn : undefined;
    if (!builtIn || UNCHECKED_BUILT_INS.includes(builtIn)) {
      return undefined;
    }
    if (getElementChildren(value).length > 0) {
      return `The accessor ${name} must hold a ${getBuiltInTypeName(element)} value, not elements`;
    }
    return isBuiltInValue(value.text(), builtIn) ? undefined :
      `The accessor ${name} is not a valid ${getBuiltInTypeName(element)} value: "${value.text()}"`;
  }
}

module.exports = {
  BodyValidatorRpc,
  getBuiltInTypeName,
  isBuiltInValue
};
