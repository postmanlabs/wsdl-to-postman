const {
    XMLParser: FastXMLParser,
    XMLValidator
  } = require('fast-xml-parser'),
  XMLBuilder = require('fast-xml-builder').default,
  UserError = require('./UserError'),
  { fixComments } = require('./utils/textUtils'),
  PARSER_ATTRIBUTE_NAME_PLACE_HOLDER = '@_',
  // A Symbol never collides with an element name, and for...in and JSON.stringify skip it.
  ORDERED_CHILDREN = Symbol('orderedChildren'),
  // Entities are left as written, as fast-xml-parser 3 did; this also means a DOCTYPE never expands any.
  optionsForFastXMLParser = {
    ignoreAttributes: false,
    removeNSPrefix: false,
    parseTagValue: true,
    trimValues: true,
    processEntities: false,
    ignoreDeclaration: true,
    ignorePiTags: true
  },
  // The merger and SchemaBuilderXSD write a definition back as text: CDATA must stay CDATA to keep it XML, and
  // documentation text such as '007' must stay a string.
  optionsForWSDLDefinition = {
    ...optionsForFastXMLParser,
    cdataPropName: '__cdata',
    parseTagValue: false
  },
  // The parsed object groups siblings by tag, so the text is kept to recover their order when it is needed.
  sourceTexts = new WeakMap(),
  childTagOrders = new WeakMap();

/**
 * Maps every node of a parsed document to the tags of its children in document order
 * @param {object} parsedDocument the object parseToObject returned
 * @returns {WeakMap} node to its child tags, undefined when the document text is unknown
 */
function buildChildTagOrders(parsedDocument) {
  const text = sourceTexts.get(parsedDocument),
    orders = new WeakMap(),
    walk = (node, entries) => {
      if (!node || typeof node !== 'object' || Array.isArray(node) || !Array.isArray(entries)) {
        return;
      }
      const tags = [],
        seen = {};
      entries.forEach((entry) => {
        const tag = Object.keys(entry).find((key) => { return key !== ':@'; }),
          position = seen[tag] || 0,
          value = node[tag];
        if (tag === undefined || tag === '#text') {
          return;
        }
        seen[tag] = position + 1;
        tags.push(tag);
        walk(Array.isArray(value) ? value[position] : (position === 0 ? value : undefined), entry[tag]);
      });
      orders.set(node, tags);
    };
  if (typeof text !== 'string') {
    return undefined;
  }
  walk(parsedDocument, new FastXMLParser({ ...optionsForFastXMLParser, preserveOrder: true }).parse(text));
  return orders;
}

/**
 * Returns the tags of a parsed node's children in document order, one entry per child, which the parsed object
 * itself cannot tell when different tags interleave. The document is parsed again the first time it is asked for.
 * @param {object} parsedDocument the object parseToObject returned, which the node belongs to
 * @param {object} node a parsed node
 * @returns {Array} the tags, undefined when the order is unknown
 */
function getChildTagOrder(parsedDocument, node) {
  if (!parsedDocument || typeof parsedDocument !== 'object') {
    return undefined;
  }
  if (!childTagOrders.has(parsedDocument)) {
    childTagOrders.set(parsedDocument, buildChildTagOrders(parsedDocument));
  }
  const orders = childTagOrders.get(parsedDocument);
  return orders ? orders.get(node) : undefined;
}

// OrderedContentBuilder overrides an internal method, so a fast-xml-builder release without it must fail loudly.
if (typeof XMLBuilder.prototype.j2x !== 'function') {
  throw new Error('fast-xml-builder no longer has XMLBuilder.prototype.j2x, which OrderedContentBuilder overrides');
}

/**
 * Builder that also writes objects whose element children must keep an order a plain object cannot hold, such as
 * <k/><v/><k/><v/>. Such an object lists its children as [{ name: value }] under ORDERED_CHILDREN, and its string
 * keys hold only its attributes.
 */
class OrderedContentBuilder extends XMLBuilder {

  /**
   * Converts the content of one element
   * @param {object} jObj the content
   * @param {number} level the indentation level of the children
   * @param {object} matcher the builder's path matcher
   * @param {object} qNameValidator the builder's name validator
   * @returns {object} { attrStr, val }
   */
  j2x(jObj, level, matcher, qNameValidator) {
    const orderedChildren = jObj && jObj[ORDERED_CHILDREN],
      own = super.j2x(jObj, level, matcher, qNameValidator);
    if (!Array.isArray(orderedChildren)) {
      return own;
    }
    let val = own.val;
    orderedChildren.forEach((child) => {
      val += super.j2x(child, level, matcher, qNameValidator).val;
    });
    return { attrStr: own.attrStr, val };
  }
}

/**
 * Class to validate inputObject.
 */
class XMLParser {
  constructor(processOptions) {
    this.attributePlaceHolder = PARSER_ATTRIBUTE_NAME_PLACE_HOLDER;
    this.parserOptions = {
      ignoreAttributes: false,
      cdataPropName: '__cdata',
      format: true,
      indentBy: '  ',
      suppressEmptyNode: true,
      suppressBooleanAttributes: false,
      processEntities: false
    };
    // set indentation as tab provided option with the Tab as value
    if (processOptions && processOptions.indentCharacter) {
      if (typeof processOptions.indentCharacter === 'string' &&
        processOptions.indentCharacter.toLowerCase() === 'tab') {
        this.parserOptions.indentBy = '\t';
      }
    }
  }

  /**
   *  parse from string xml into js object
   * @param {string} xmlDocumentContent the binding operation object
   * @param {boolean} validateXML should validate the xml as well or not
   * @param {object} options parse options
   * @param {boolean} options.isDefinition false for a message, which keeps CDATA as text and typed values
   * @returns {object} the parsed object
   */
  parseToObject(xmlDocumentContent, validateXML = true, { isDefinition = true } = {}) {
    if (!xmlDocumentContent) {
      throw new UserError('Provided WSDL definition is invalid.');
    }

    const fixedXML = fixComments(xmlDocumentContent);

    if (validateXML) {
      const validationResult = XMLValidator.validate(fixedXML, {
        allowBooleanAttributes: true
      });

      if (validationResult !== true) {
        throw new UserError('Provided WSDL definition is invalid XML.');
      }
    }

    let parsed = new FastXMLParser(isDefinition ? optionsForWSDLDefinition : optionsForFastXMLParser).parse(fixedXML);

    if (!parsed) {
      throw new UserError('Provided WSDL definition is invalid XML.');
    }
    if (typeof parsed === 'object') {
      sourceTexts.set(parsed, fixedXML);
    }
    return parsed;
  }

  /**
   *  parse from string xml into js object
   * @param {string} xmlDocumentContent the binding operation object
   * @returns {object} the parsed object
   */
  safeParseToObject(xmlDocumentContent) {
    if (!xmlDocumentContent) {
      return '';
    }

    try {
      const fixedXML = fixComments(xmlDocumentContent),
        parsed = new FastXMLParser(optionsForWSDLDefinition).parse(fixedXML);
      // fast-xml-parser 5 returns {} for text with no XML in it, where 3 threw.
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length === 0) {
        return '';
      }
      if (parsed && typeof parsed === 'object') {
        sourceTexts.set(parsed, fixedXML);
      }
      return parsed;
    }
    catch (_e) {
      // ignore errors while parsing data
      return '';
    }
  }

  /**
  * Takes a jsonObject and parses to xml
  * @param {object} jsonObject the object to convert into xml
  * @param {string} protocol  the protocol to implement the message default 'soap'
  * @returns {string} the xml representation of the object
  */
  parseObjectToXML(jsonObject) {
    if (jsonObject === null || jsonObject === undefined) {
      throw new UserError('Provided WSDL definition is invalid.');
    }
    let parser = new OrderedContentBuilder(this.parserOptions),
      xml = parser.build(jsonObject);
    return xml;
  }
}

module.exports = {
  XMLParser,
  ORDERED_CHILDREN,
  getChildTagOrder
};
