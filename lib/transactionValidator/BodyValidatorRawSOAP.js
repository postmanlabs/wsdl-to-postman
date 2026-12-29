const { BodyMismatch } = require('./../utils/BodyMismatch'),
  libxml = require('libxmljs2'),
  { BodyValidatorRpc } = require('./BodyValidatorRpc'),
  { SOAPMessageHelper } = require('../utils/SOAPMessageHelper'),
  {
    getCleanSchema,
    validateMessageWithSchema,
    unwrapAndCleanBody,
    removeXMLNSFromRoot,
    getMessagePayload,
    getMessageNamespace,
    findNSKeysWithSameTargetThanSchema,
    replaceNSKeysWithSameTargetThanSchema
  } = require('../utils/messageWithSchemaValidation'),
  INVALID_BODY_REASON_CODE = 'INVALID_BODY',
  INVALID_RESPONSE_BODY_REASON_CODE = 'INVALID_RESPONSE_BODY',
  RESPONSE_BODY_PROPERTY = 'RESPONSE_BODY',
  BODY_PROPERTY = 'BODY',
  RESPONSE_BODY_NOT_PROVIDED_MSG = 'Response body not provided',
  REQUEST_BODY_NOT_PROVIDED_MSG = 'Request body not provided',
  RESPONSE_BODY_UNKNOWN_ROOT_MSG = 'The response body is not a message of the operation',
  REQUEST_BODY_UNKNOWN_ROOT_MSG = 'The request body is not a message of the operation',
  MISSING_SCHEMA_ERROR_PART = 'This element is not expected',
  // The reason the schema-based validation gives when the detailed reasons are not asked for.
  INVALID_BODY_DEFAULT_MESSAGE = 'The request body didn\'t match the specified schema',
  GLOBAL_KEY = '//soap:Body',
  // The element the fields of a document style type= part are validated in, as the type is that of Body itself.
  TYPE_CONTENT_ELEMENT = '__postmanTypeContent',
  ELEMENT_NODE = 'element',
  FAULT_TAG = 'Fault',
  // SOAP 1.1 and SOAP 1.2 name the detail of a Fault differently.
  FAULT_DETAIL_TAGS = ['detail', 'Detail'],
  {
    isPmVariable
  } = require('../utils/textUtils'),
  {
    GET_METHOD
  } = require('../utils/httpUtils'),
  { getQNameLocal, isSameNamespace } = require('../utils/XMLParsedUtils'),
  { generatePrefixedElementName } = require('../utils/WSDLElementUtils'),
  { getBodyPartNames, getTypePartContent } = require('../utils/soapBindingMessage'),
  { ERROR_ELEMENT_IDENTIFIER } = require('../constants/processConstants');

/**
 * Returns the tag name a generated message writes its root with: its name, else its prefixed name
 * @param {string} message the generated envelope
 * @param {Element} element the message root
 * @returns {string} the tag name
 */
function getWrittenTagName(message, element) {
  const prefixedName = generatePrefixedElementName(element);
  return prefixedName !== element.name && getMessagePayload(message, element.name) === undefined &&
    getMessagePayload(message, prefixedName) !== undefined ? prefixedName : element.name;
}

/**
 * Returns the name and namespace an element is written with as a child of Body, as SOAPBody writes a message root
 * @param {Element} element the element
 * @returns {object} { local, namespace }, namespace '' when unqualified
 */
function getWrittenIdentity(element) {
  return {
    local: getQNameLocal(generatePrefixedElementName(element).replace(/^@/, '')),
    namespace: typeof element.namespace === 'string' ? element.namespace : ''
  };
}

/**
 * Returns the name and namespace of a parsed element
 * @param {object} node the libxmljs2 element
 * @returns {object} { local, namespace }, namespace '' when unqualified
 */
function getNodeIdentity(node) {
  return { local: node.name(), namespace: node.namespace() ? node.namespace().href() : '' };
}

/**
 * Tells whether two names with their namespaces are the same
 * @param {object} identity { local, namespace }
 * @param {object} other { local, namespace }
 * @returns {boolean} true when both are equal
 */
function isSameIdentity(identity, other) {
  return identity.local === other.local && isSameNamespace(identity.namespace, other.namespace);
}

/**
 * Writes a name with its namespace for a mismatch reason
 * @param {object} identity { local, namespace }
 * @returns {string} e.g. PlaceOrder ("urn:ord"), or Ping (no namespace)
 */
function describeIdentity(identity) {
  return `${identity.local} (${identity.namespace ? `"${identity.namespace}"` : 'no namespace'})`;
}

/**
 * Returns the element children of a child of an envelope, its Body by default
 * @param {string} body the envelope
 * @param {string} name the local name of the envelope child, Body or Header
 * @returns {object} { children, text }: the libxmljs2 elements and the text the child holds outside them, or
 *  { reason } when the text is not an envelope with that child
 */
function getEnvelopeChildren(body, name = 'Body') {
  let document;
  try {
    document = libxml.parseXml(String(body).replace(/^\s+/, ''));
  }
  catch (error) {
    return { reason: `The body is not well-formed XML: ${String(error.message).trim()}` };
  }
  const elementChildren = (node) => {
      return node.childNodes().filter((child) => { return child.type() === ELEMENT_NODE; });
    },
    soapBody = document.root() ? elementChildren(document.root()).find((node) => { return node.name() === name; }) :
      undefined;
  return soapBody ? {
    children: elementChildren(soapBody),
    text: soapBody.childNodes().filter((child) => { return ['text', 'cdata'].includes(child.type()); })
      .map((child) => { return child.text(); }).join('').trim()
  } :
    { reason: `The body is not a SOAP envelope with a ${name} element` };
}

/**
 * Returns the header fault a Header child is written as
 * @param {object} node the libxmljs2 element
 * @param {Array} headerFaults the header fault elements of the operation
 * @returns {Element} the header fault element, undefined when the node is none of them
 */
function getHeaderFaultOf(node, headerFaults) {
  return headerFaults.find((element) => { return isSameIdentity(getWrittenIdentity(element), getNodeIdentity(node)); });
}

/**
 * Class to validate a postman request body
 */
class BodyValidatorRawSOAP {

  /**
   * Validate body string and return mismatches
   * @param {String} body Message in body
   * @param {Object} wsdlObject Object generated from wsdl document
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @param {Boolean} isResponse True if provided message is in a response, False if is in a request
   * @param {object} options options validation process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {object} elementFromWSDLMessage the element from message
   * @param {Array} bodyLayout what a document style Body holds (getBodyLayout), undefined when it is not known
   * @returns {Array} List of mismatches found
   */
  validate(body, wsdlObject, operationFromWSDL, isResponse, options, xmlParser,
    elementFromWSDLMessage, bodyLayout) {
    let mismatches = [],
      bodyChildren;
    const {
        validationPropertiesToIgnore
      } = options,
      mismatchProperty = isResponse ? RESPONSE_BODY_PROPERTY : BODY_PROPERTY;

    if (validationPropertiesToIgnore && validationPropertiesToIgnore.includes(mismatchProperty)) {
      return mismatches;
    }

    // A root that names no message of the operation has nothing to be validated against.
    if (body && !elementFromWSDLMessage) {
      return [{
        property: mismatchProperty,
        transactionJsonPath: isResponse ? '$.response.body' : '$.request.body',
        schemaJsonPath: operationFromWSDL.xpathInfo.xpath,
        reasonCode: isResponse ? INVALID_RESPONSE_BODY_REASON_CODE : INVALID_BODY_REASON_CODE,
        reason: isResponse ? RESPONSE_BODY_UNKNOWN_ROOT_MSG : REQUEST_BODY_UNKNOWN_ROOT_MSG
      }];
    }
    // No schema declares an rpc wrapper (WSDL 1.1 section 3.5 defines it), so it is checked against the parts.
    if (body && elementFromWSDLMessage.isRpcWrapper) {
      return new BodyValidatorRpc().validate(body, elementFromWSDLMessage, operationFromWSDL, isResponse, options,
        this.getBodyFromSchema(wsdlObject, operationFromWSDL, elementFromWSDLMessage, xmlParser, false),
        getBodyPartNames(operationFromWSDL, !isResponse));
    }
    bodyChildren = body && Array.isArray(bodyLayout) ? getEnvelopeChildren(body) : undefined;
    if (bodyChildren && bodyChildren.reason) {
      return [this.getProblemMismatch(bodyChildren, body, options.suggestAvailableFixes ?
        this.getBodyFromSchema(wsdlObject, operationFromWSDL, elementFromWSDLMessage, xmlParser, false) : undefined,
      operationFromWSDL, isResponse, options)];
    }
    if (bodyChildren) {
      return this.validateDocumentBody(body, bodyChildren, bodyLayout, wsdlObject, operationFromWSDL,
        isResponse, options, xmlParser, elementFromWSDLMessage);
    }
    if (body) {
      mismatches = this.validateRoot(body, getMessagePayload(body, elementFromWSDLMessage.name),
        getMessageNamespace(body, elementFromWSDLMessage.name), wsdlObject, operationFromWSDL, isResponse, options,
        xmlParser, elementFromWSDLMessage);
    }
    else if (operationFromWSDL.method !== GET_METHOD) {
      mismatches = [
        {
          property: isResponse ? RESPONSE_BODY_PROPERTY : BODY_PROPERTY,
          transactionJsonPath: isResponse ? '$.response.body' : '$.request.body',
          schemaJsonPath: operationFromWSDL.xpathInfo.xpath,
          reasonCode: isResponse ? INVALID_RESPONSE_BODY_REASON_CODE : INVALID_BODY_REASON_CODE,
          reason: isResponse ? RESPONSE_BODY_NOT_PROVIDED_MSG : REQUEST_BODY_NOT_PROVIDED_MSG
        }
      ];
    }
    return mismatches;
  }

  /**
   * Validates the envelope of a fault raised while processing a header block: Header holds one of the operation's
   * header fault elements, which must match its part (WSDL 1.1 section 3.7), and Body only a Fault without detail,
   * which must not carry header errors (SOAP 1.1 section 4.4)
   * @param {String} body the envelope
   * @param {Object} wsdlObject Object generated from wsdl document
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @param {object} options options validation process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {Array} List of mismatches found
   */
  validateHeaderFault(body, wsdlObject, operationFromWSDL, options, xmlParser) {
    const { validationPropertiesToIgnore } = options,
      header = getEnvelopeChildren(body, 'Header'),
      soapBody = getEnvelopeChildren(body),
      envelopeNamespace = new SOAPMessageHelper().getSOAPNamespaceFromProtocol(operationFromWSDL.protocol),
      headerFaults = operationFromWSDL.headerFaults,
      // Header may hold other blocks too; only the header fault is the operation's to check.
      found = this.getHeaderFaultNodes(header.children || [], headerFaults),
      headerFault = found.length === 1 ? getHeaderFaultOf(found[0], headerFaults) : undefined,
      fault = (soapBody.children || [])[0],
      toMismatch = (problem) => {
        return this.getProblemMismatch(problem, body, options.suggestAvailableFixes ?
          new SOAPMessageHelper().convertHeaderFaultToMessage(headerFault || headerFaults[0],
            operationFromWSDL.protocol, xmlParser) :
          undefined, operationFromWSDL, true, options);
      },
      problems = [];
    if (validationPropertiesToIgnore && validationPropertiesToIgnore.includes(RESPONSE_BODY_PROPERTY)) {
      return [];
    }
    if (header.reason || soapBody.reason) {
      problems.push({ reason: header.reason || soapBody.reason });
    }
    else {
      if (!headerFault) {
        const expected = headerFaults.map((element) => { return describeIdentity(getWrittenIdentity(element)); });
        problems.push({ reason: `The Header of a header fault must hold one of ${expected.join(', ')}, once` +
          (found.length > 0 ? `, not ${found.map((node) => { return describeIdentity(getNodeIdentity(node)); })
            .join(', ')}` : '; it holds none') });
      }
      if (soapBody.children.length !== 1 || soapBody.text ||
        !isSameIdentity(getNodeIdentity(fault), { local: FAULT_TAG, namespace: envelopeNamespace })) {
        problems.push({ reason: `The Body of a header fault must hold only a Fault in "${envelopeNamespace}"` });
      }
      else if (fault.childNodes().some((child) => {
        return child.type() === ELEMENT_NODE && FAULT_DETAIL_TAGS.includes(child.name());
      })) {
        problems.push({ reason: 'The Fault of a header fault must have no detail' });
      }
    }
    if (problems.length > 0) {
      return this.handleDetailedBlobValidation(problems.map(toMismatch), options.detailedBlobValidation);
    }
    // As in a Body, a header fault whose element or type does not resolve has no schema to check its content with.
    if (headerFault.type === ERROR_ELEMENT_IDENTIFIER) {
      return [];
    }
    if (headerFault.partKind === 'type' && headerFault.isComplex && Array.isArray(headerFault.children)) {
      // As in a document style Body, each field must be one of the type's, written with its name and namespace.
      const fields = this.matchBodyLayout(found[0].childNodes().filter((child) => {
        return child.type() === ELEMENT_NODE;
      }), [{ element: headerFault, isTypeContent: true }]);
      return this.handleDetailedBlobValidation((fields.problems.length > 0 ? fields.problems :
        this.validateTypeContent(fields.matches[0].nodes, headerFault, wsdlObject, options, xmlParser,
          { scope: found[0], name: 'Header' })).map(toMismatch), options.detailedBlobValidation);
    }
    if (headerFault.partKind === 'type') {
      return this.validateBuiltInAccessor(found[0], headerFault).map(toMismatch);
    }
    return this.validateRoot(body, found[0].toString(), getWrittenIdentity(headerFault).namespace, wsdlObject,
      operationFromWSDL, true, options, xmlParser, headerFault);
  }

  /**
   * Tells whether an envelope is that of a header fault of an operation: its Header holds one of the operation's
   * header fault elements
   * @param {String} body the envelope
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @returns {boolean} true for such an envelope
   */
  isHeaderFaultEnvelope(body, operationFromWSDL) {
    const headerFaults = Array.isArray(operationFromWSDL.headerFaults) ? operationFromWSDL.headerFaults : [];
    return headerFaults.length > 0 &&
      this.getHeaderFaultNodes(getEnvelopeChildren(body, 'Header').children || [], headerFaults).length > 0;
  }

  /**
   * Returns the children of Header that are written as header faults of the operation
   * @param {Array} nodes the libxmljs2 element children of Header
   * @param {Array} headerFaults the header fault elements of the operation
   * @returns {Array} the libxmljs2 elements
   */
  getHeaderFaultNodes(nodes, headerFaults) {
    return nodes.filter((node) => { return getHeaderFaultOf(node, headerFaults) !== undefined; });
  }

  /**
   * Validates a message root against the schema of its namespace
   * @param {String} body Message in body
   * @param {String} payload the root element as written, undefined when it is not found
   * @param {String} namespaceURL the namespace of the root, which selects the schema
   * @param {Object} wsdlObject Object generated from wsdl document
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @param {Boolean} isResponse True if provided message is in a response, False if is in a request
   * @param {object} options options validation process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {object} elementFromWSDLMessage the element of the root
   * @returns {Array} List of mismatches found
   */
  validateRoot(body, payload, namespaceURL, wsdlObject, operationFromWSDL, isResponse, options, xmlParser,
    elementFromWSDLMessage) {
    const { detailedBlobValidation } = options,
      { cleanSchema, isSchemaXSDDefault, schemaTargetNamespace } =
        getCleanSchema(wsdlObject.xmlParsed, wsdlObject, wsdlObject.version, xmlParser, namespaceURL),
      keysFromNSSameTargetThanSchema = findNSKeysWithSameTargetThanSchema(wsdlObject.allNameSpaces,
        schemaTargetNamespace),
      rawXmlMessage = replaceNSKeysWithSameTargetThanSchema(keysFromNSSameTargetThanSchema,
        isSchemaXSDDefault ? payload : removeXMLNSFromRoot(payload)),
      errors = validateMessageWithSchema(rawXmlMessage, cleanSchema);
    if (errors.length === 0) {
      return [];
    }
    return this.handleDetailedBlobValidation(this.filterSchemaValidationErrors(errors, options),
      detailedBlobValidation).map((error) => {
      const currentBody = detailedBlobValidation ? rawXmlMessage : body,
        generatedBody = this.getBodyFromSchema(
          wsdlObject,
          operationFromWSDL,
          elementFromWSDLMessage,
          xmlParser,
          detailedBlobValidation
        ),
        // Compared with the cleaned payload, the generated one must lose the same prefixes.
        expectedBody = detailedBlobValidation ?
          replaceNSKeysWithSameTargetThanSchema(keysFromNSSameTargetThanSchema, generatedBody) :
          generatedBody,
        mismatch = new BodyMismatch(error, currentBody, expectedBody, operationFromWSDL, isResponse, options);
      return mismatch.getMismatch();
    });
  }

  /**
   * Validates a document style Body: its element children must be the body parts the binding selects, in order and
   * each once, written with their names and namespaces (WSDL 1.1 section 3.5), and each part must match its schema
   * @param {String} body Message in body
   * @param {object} bodyContent { children, text }: the libxmljs2 element children of Body and its other text
   * @param {Array} bodyLayout what the Body holds, [{ element, isTypeContent }]
   * @param {Object} wsdlObject Object generated from wsdl document
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @param {Boolean} isResponse True if provided message is in a response, False if is in a request
   * @param {object} options options validation process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {object} elementFromWSDLMessage the element the Body is generated from
   * @returns {Array} List of mismatches found
   */
  validateDocumentBody(body, bodyContent, bodyLayout, wsdlObject, operationFromWSDL, isResponse, options, xmlParser,
    elementFromWSDLMessage) {
    const { matches, problems } = this.matchBodyLayout(bodyContent.children, bodyLayout),
      toMismatches = (found) => {
        const expectedBody = options.suggestAvailableFixes ?
          this.getBodyFromSchema(wsdlObject, operationFromWSDL, elementFromWSDLMessage, xmlParser, false) : undefined;
        return found.map((problem) => {
          return this.getProblemMismatch(problem, body, expectedBody, operationFromWSDL, isResponse, options);
        });
      };
    let mismatches;
    // Body holds elements only (SOAP 1.1 section 4.3); text outside the parts is no part of the message.
    if (bodyContent.text) {
      problems.unshift({ reason: `The Body must hold no text outside its parts, not "${bodyContent.text}"` });
    }
    // A Body of other elements is not checked against the schema: there is no part to check it as.
    if (problems.length > 0) {
      return this.handleDetailedBlobValidation(toMismatches(problems), options.detailedBlobValidation);
    }
    mismatches = matches.reduce((all, { entry, nodes }) => {
      // A part whose element or type does not resolve has no schema: it must be there, as the rpc accessor of one
      // must, but its content cannot be checked.
      if (entry.element.type === ERROR_ELEMENT_IDENTIFIER) {
        return all;
      }
      if (entry.isTypeContent) {
        return all.concat(toMismatches(this.validateTypeContent(nodes, entry.element, wsdlObject, options,
          xmlParser)));
      }
      if (entry.element.partKind === 'type') {
        return all.concat(toMismatches(this.validateBuiltInAccessor(nodes[0], entry.element)));
      }
      return all.concat(this.validateRoot(body, nodes[0].toString(), getWrittenIdentity(entry.element).namespace,
        wsdlObject, operationFromWSDL, isResponse, options, xmlParser, entry.element));
    }, []);
    // A schema that cannot be used fails every part with the same reason, which is one problem.
    mismatches = mismatches.filter((mismatch, index) => {
      return mismatches.findIndex((other) => {
        return other.reasonCode === mismatch.reasonCode && other.reason === mismatch.reason;
      }) === index;
    });
    return this.handleDetailedBlobValidation(mismatches, options.detailedBlobValidation);
  }

  /**
   * Pairs the element children of Body with what the Body holds. A type= part of a complex type takes the children
   * up to the next element of a later part, each of which must be one of its fields.
   * @param {Array} bodyChildren the libxmljs2 element children of Body
   * @param {Array} bodyLayout what the Body holds, [{ element, isTypeContent }]
   * @returns {object} { matches: [{ entry, nodes }], problems: [{ reason }] }
   */
  matchBodyLayout(bodyChildren, bodyLayout) {
    const found = bodyChildren.map(getNodeIdentity),
      expected = bodyLayout.map((entry) => {
        return entry.isTypeContent ?
          { entry, fields: getTypePartContent(entry.element).map(getWrittenIdentity) } :
          { entry, identity: getWrittenIdentity(entry.element) };
      }),
      matches = [],
      problems = [];
    let index = 0;
    expected.forEach((item, position) => {
      const laterParts = expected.slice(position + 1).filter((later) => { return later.identity; }),
        startsLaterPart = (identity) => {
          return laterParts.some((later) => { return isSameIdentity(later.identity, identity); });
        };
      if (item.fields) {
        const end = found.findIndex((identity, position) => { return position >= index && startsLaterPart(identity); }),
          nodes = bodyChildren.slice(index, end === -1 ? found.length : end);
        found.slice(index, index + nodes.length).filter((identity) => {
          return !item.fields.some((field) => { return isSameIdentity(field, identity); });
        }).forEach((identity) => {
          problems.push({ reason: `The element ${describeIdentity(identity)} is not a field of the type ` +
            `${item.entry.element.xsdType ? item.entry.element.xsdType.local : item.entry.element.name} of part ` +
            `${item.entry.element.partName}` });
        });
        index += nodes.length;
        matches.push({ entry: item.entry, nodes });
      }
      else if (index < found.length && isSameIdentity(item.identity, found[index])) {
        matches.push({ entry: item.entry, nodes: [bodyChildren[index]] });
        index++;
      }
      else {
        index = found.length + 1;
      }
    });
    if (index !== found.length) {
      problems.splice(0, problems.length, this.getLayoutProblem(found, expected));
    }
    return { matches, problems };
  }

  /**
   * Describes how the element children of Body differ from the parts the Body must hold
   * @param {Array} found the { local, namespace } of the children
   * @param {Array} expected the parts, { identity } or { entry, fields } for a type= part
   * @returns {object} { reason }
   */
  getLayoutProblem(found, expected) {
    const sameNames = expected.length === found.length && expected.every((item, index) => {
        return item.identity && item.identity.local === found[index].local;
      }),
      describeExpected = expected.map((item) => {
        return item.identity ? describeIdentity(item.identity) :
          `the fields of the type of part ${item.entry.element.partName}`;
      }),
      describeList = (list) => { return list.length > 0 ? list.join(', ') : 'nothing'; };
    if (sameNames) {
      const index = expected.findIndex((item, position) => {
          return !isSameIdentity(item.identity, found[position]);
        }),
        { local, namespace } = expected[index].identity;
      return { reason: `The element ${local} must be ${namespace ? `in namespace "${namespace}"` : 'unqualified'}, ` +
        `not ${found[index].namespace ? `in "${found[index].namespace}"` : 'unqualified'}` };
    }
    if (expected.length === 0) {
      return { reason: `The Body must be empty, not hold ${describeList(found.map(describeIdentity))}` };
    }
    return { reason: `The Body must hold ${describeList(describeExpected)}, in that order and nothing else` +
      (found.length > 0 ? `, not ${describeList(found.map(describeIdentity))}` : '; it is empty') };
  }

  /**
   * Validates the fields of a document style type= part of a complex type against that type, inside an element of
   * the type added to its schema
   * @param {Array} nodes the libxmljs2 elements of the fields
   * @param {Element} part the part element
   * @param {Object} wsdlObject Object generated from wsdl document
   * @param {object} options options validation process
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @param {object} container { scope, name }: the libxmljs2 element the fields are in, whose prefixed namespace
   *  declarations they may use (undefined when each field declares its own), and what holds them in the reasons,
   *  Body by default
   * @returns {Array} [{ reason }]
   */
  validateTypeContent(nodes, part, wsdlObject, options, xmlParser, { scope, name = 'Body' } = {}) {
    const type = part.xsdType || {},
      { cleanSchema, isSchemaXSDDefault, schemaTargetNamespace } = type.local ?
        getCleanSchema(wsdlObject.xmlParsed, wsdlObject, wsdlObject.version, xmlParser, type.namespace) : {},
      closingTag = typeof cleanSchema === 'string' ? cleanSchema.lastIndexOf('</') : -1,
      schemaPrefix = typeof cleanSchema === 'string' ? ((/<([\w.-]+:)?schema[\s>]/).exec(cleanSchema) || [])[1] || '' :
        '',
      declaration = isSchemaXSDDefault ?
        `<${schemaPrefix}element name="${TYPE_CONTENT_ELEMENT}" xmlns:pmtc="${type.namespace}" ` +
          `type="pmtc:${type.local}"/>` :
        `<${schemaPrefix}element name="${TYPE_CONTENT_ELEMENT}" type="${type.local}"/>`,
      content = nodes.map((node) => { return node.toString(); }).join(''),
      // A field serialised on its own loses the declarations of its parents, e.g. the xsi of an xsi:type label.
      declarations = (scope ? scope.namespaces() : []).filter((namespace) => { return namespace.prefix(); })
        .map((namespace) => { return ` xmlns:${namespace.prefix()}="${namespace.href()}"`; }).join(''),
      payload = replaceNSKeysWithSameTargetThanSchema(
        findNSKeysWithSameTargetThanSchema(wsdlObject.allNameSpaces, schemaTargetNamespace),
        isSchemaXSDDefault ?
          `<${TYPE_CONTENT_ELEMENT} xmlns="${type.namespace}"${declarations}>${content}</${TYPE_CONTENT_ELEMENT}>` :
          `<${TYPE_CONTENT_ELEMENT}${declarations}>${content}</${TYPE_CONTENT_ELEMENT}>`),
      // The type is only found in the schema of its own namespace.
      errors = closingTag === -1 || schemaTargetNamespace !== type.namespace ? [] : validateMessageWithSchema(payload,
        cleanSchema.slice(0, closingTag) + declaration + cleanSchema.slice(closingTag));
    return this.filterSchemaValidationErrors(errors, options).map((error) => {
      return { reason: String(error.message).replace(new RegExp(`Element '(\\{[^}]*\\})?${TYPE_CONTENT_ELEMENT}'`),
        `The ${name} (the fields of type ${type.local})`) };
    });
  }

  /**
   * Validates the value of a document style type= part of an XSD built-in type, an accessor named after the part
   * @param {object} node the libxmljs2 accessor
   * @param {Element} part the part element
   * @returns {Array} [{ reason, reasonCode }]
   */
  validateBuiltInAccessor(node, part) {
    const reason = new BodyValidatorRpc().validateBuiltInValue(node, part, node.name());
    return reason ? [{ reason, reasonCode: 'INVALID_TYPE' }] : [];
  }

  /**
   * Formats a problem of a document style Body as a mismatch, the whole body being the value to fix
   * @param {object} problem { reason, reasonCode }
   * @param {String} body Message in body
   * @param {String} expectedBody the envelope the converter generates, undefined when no fix is asked for
   * @param {Object} operationFromWSDL wsdlObject operation's
   * @param {Boolean} isResponse True if provided message is in a response, False if is in a request
   * @param {object} options options validation process
   * @returns {object} the mismatch
   */
  getProblemMismatch(problem, body, expectedBody, operationFromWSDL, isResponse, options) {
    const defaultReasonCode = isResponse ? INVALID_RESPONSE_BODY_REASON_CODE : INVALID_BODY_REASON_CODE,
      mismatch = {
        property: isResponse ? RESPONSE_BODY_PROPERTY : BODY_PROPERTY,
        transactionJsonPath: isResponse ? '$.response.body' : '$.request.body',
        schemaJsonPath: operationFromWSDL.xpathInfo.xpath,
        // As for the schema errors, without detailed reasons one mismatch covers the whole body.
        reasonCode: options.detailedBlobValidation ? problem.reasonCode || defaultReasonCode : defaultReasonCode,
        reason: options.detailedBlobValidation ? problem.reason : INVALID_BODY_DEFAULT_MESSAGE
      };
    if (options.suggestAvailableFixes) {
      mismatch.suggestedFix = { key: GLOBAL_KEY, actualValue: body, suggestedValue: expectedBody };
    }
    return mismatch;
  }

  /**
   * @description Filter the obtained schema validation errors
   * according to the sent options
   * @param {Array} errors schema validation errors
   * @param {object} options options validation process
   * @returns {Array} filtered validation errors
   */
  filterSchemaValidationErrors(errors, options) {
    let filteredErrors = errors;
    const {
      ignoreUnresolvedVariables,
      showMissingInSchemaErrors
    } = options;
    if (ignoreUnresolvedVariables) {
      filteredErrors = errors.filter((error) => {
        if (error.code !== 1824) {
          return true;
        }
        return error.code === 1824 && !isPmVariable(error.str1);
      });
    }

    if (showMissingInSchemaErrors !== undefined && showMissingInSchemaErrors === false) {
      filteredErrors = filteredErrors.filter((error) => {
        const isMissingInSchemaError = (
          error.code === 1871 &&
          error.message.includes(MISSING_SCHEMA_ERROR_PART)
        );
        return !isMissingInSchemaError;
      });
    }
    return filteredErrors;
  }

  /**
 * filter errors depending on detailedBlobValidation option
 * @param {array} errors the array of errors to report
 * @param {boolean} detailedBlobValidation option to define if error will be reported with detail or not
 * @returns {array} an array with errors depending on detailedBlobValidation option
 */
  handleDetailedBlobValidation(errors, detailedBlobValidation) {
    if (!detailedBlobValidation && errors.length > 0) {
      return [errors[0]];
    }
    return errors;
  }

  /**
   * generate a correct body from the wsdl schema
   * @param {object} wsdlObject the wsdlObject from the wsdl file
   * @param {object} operationFromWsdl the current operation object
   * @param {object} elementFromWSDLMessage the wsdl element for creating the message
   * @param {object} xmlParser injects the parse that will be used
   * @param {boolean} detailed defines if generated body will contain all namespaces and envelope tags or not
   * @returns {string} the correct body from the wsdl document schema
   */
  getBodyFromSchema(wsdlObject, operationFromWsdl, elementFromWSDLMessage, xmlParser, detailed) {
    const messageHelper = new SOAPMessageHelper();
    let message = messageHelper.convertInputToMessage(elementFromWSDLMessage,
      wsdlObject.securityPolicyArray,
      operationFromWsdl.protocol,
      xmlParser
    );
    if (detailed) {
      message = unwrapAndCleanBody(message, getWrittenTagName(message, elementFromWSDLMessage));
    }
    return message;
  }

}

module.exports = {
  BodyValidatorRawSOAP
};
