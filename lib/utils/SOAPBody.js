const
  {
    getValueExample
  } = require('./knownTypes'),
  { generatePrefixedElementName } = require('./WSDLElementUtils'),
  {
    ELEMENT_NOT_FOUND
  } = require('../constants/messageConstants'),
  {
    ERROR_ELEMENT_IDENTIFIER
  } = require('../constants/processConstants'),
  { ORDERED_CHILDREN } = require('../XMLParser'),
  { getQNamePrefix } = require('./XMLParsedUtils'),
  { BuiltInTypeConverter } = require('../../assets/xsd2jsonschemafaker'),
  // Built-in part types that xsd2jsonschema bounds when an element has them, so a part in an envelope samples
  // like such an element. URLs and form bodies are not envelopes and keep their samples.
  BOUNDED_PART_TYPES = ['int', 'long', 'short', 'unsignedInt', 'unsignedLong', 'unsignedShort'],
  builtInTypes = new BuiltInTypeConverter(),
  // Nested repeats multiply, so a deep chain of them would exhaust memory; no element is written more often.
  MAX_COPIES = 64,
  XSI_NAMESPACE = 'http://www.w3.org/2001/XMLSchema-instance',
  XSD_NAMESPACE = 'http://www.w3.org/2001/XMLSchema',
  SOAP_ENCODING_NAMESPACE = 'http://schemas.xmlsoap.org/soap/encoding/',
  // SOAP 1.1 section 5 labels are declared with the prefixes SoapUI and the specification examples use.
  ENCODING_PREFIXES = new Map([[XSI_NAMESPACE, 'xsi'], [XSD_NAMESPACE, 'xsd'], [SOAP_ENCODING_NAMESPACE, 'soapenc']]),
  RESERVED_PREFIXES = ['xml', 'xmlns'];

/**
 * Tells whether an Element child is an attribute
 * @param {Element} child the child
 * @returns {boolean} true for an attribute
 */
function isAttribute(child) {
  return String(child.name).startsWith('@');
}

/**
 * Escapes the markup characters of a text for element content or a double-quoted attribute value. The shared
 * builder writes values as given (processEntities is off so that values copied from the WSDL keep their references).
 * @param {*} value the value, plain text when a string
 * @param {boolean} inAttribute true for an attribute value
 * @returns {*} the escaped string, other values unchanged
 */
function escapeXML(value, inAttribute) {
  if (typeof value !== 'string') {
    return value;
  }
  // Parsers normalise a literal CR in text, and TAB, LF and CR in attribute values, so they are written as references.
  const escaped = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
  return inAttribute ? escaped.replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;') : escaped;
}

/**
 * Class to map some element nodes into xml messages
 * for soap calls
 */
class SOAPBody {

  constructor(xmlParser) {
    this.parserAttributePlaceHolder = xmlParser.attributePlaceHolder;
    this.multipliers = new WeakMap();
  }

  /**
   * Takes a soap message parent object and
   * returns an object with all the populated information
   * @param {WSDLElement} soapMessageParent the soap Message Parent
   * @param {string} protocol  the protocol to implement the message default 'soap'
   * @returns {object} with the structure and values
   */
  create(soapMessageParent, protocol) {
    if (!soapMessageParent) {
      return {};
    }
    this.typeLabels = soapMessageParent.encodingStyle ? this.getTypeLabelPrefixes(soapMessageParent, protocol) :
      undefined;
    // Without a reference to name (a message with no message attribute, a WSDL 2.0 #none) there is no element
    // to stand in for.
    if (soapMessageParent.type === ERROR_ELEMENT_IDENTIFIER && !soapMessageParent.missingReference) {
      return {
        error: ELEMENT_NOT_FOUND + ' ' + soapMessageParent.name
      };
    }
    let traverseOrder = [],
      messageJSObject = {},
      messageParametersQueue = [],
      createdJavascriptObjectQueue = [],
      visitedElements = new Set();
    messageParametersQueue.push(soapMessageParent);
    createdJavascriptObjectQueue.push(messageJSObject);
    while (messageParametersQueue.length > 0) {
      let currentMessageParameter = messageParametersQueue.shift(),
        createdJSOBjectReference = createdJavascriptObjectQueue.shift();
      traverseOrder.push(currentMessageParameter);
      if (!visitedElements.has(currentMessageParameter)) {
        createdJSOBjectReference = this.processMessageParent(currentMessageParameter, messageJSObject,
          createdJSOBjectReference, visitedElements);
        if (this.typeLabels) {
          this.declareEncoding(currentMessageParameter, messageJSObject, protocol);
        }
      }
      this.processChildren(currentMessageParameter, createdJSOBjectReference, visitedElements, messageParametersQueue,
        createdJavascriptObjectQueue);
    }
    while (traverseOrder.length > 0) {
      traverseOrder.shift();
    }
    this.declareNestedPrefixes(soapMessageParent, messageJSObject);
    return messageJSObject;
  }

  /**
  * Initializes the parent in the soap messages
  * @param {object} currentMessageParameter the current message parameter
  * @param {object} messageJSObject the object assign the value property
  * @param {Set} visitedElements visited elements in message
  * @param {Array} messageParametersQueue the queue with the parameters
  * @param {Array} createdJavascriptObjectQueue the queue of the created object elemets
  * @returns {*} nothing
  */
  processChildren(currentMessageParameter, messageJSObject, visitedElements, messageParametersQueue,
    createdJavascriptObjectQueue) {

    if (typeof currentMessageParameter !== 'object' || typeof currentMessageParameter.children !== 'object') {
      return;
    }

    // In a plan every copy of a child shares one value, which the walk fills once, so nested repeats need no
    // cloning. Without a plan each occurrence gets its own value, so unplanned trees render as they always have.
    const multiplier = this.multipliers.get(messageJSObject) || 1,
      occurrences = this.getChildOccurrences(currentMessageParameter, multiplier),
      isPlanned = occurrences !== currentMessageParameter.children,
      counts = new Map(),
      values = new Map();
    let previousName;
    occurrences.forEach((child) => { counts.set(child, (counts.get(child) || 0) + 1); });
    for (let childrenIndex = 0; childrenIndex < occurrences.length; childrenIndex++) {
      let elementChild = occurrences[childrenIndex],
        elementChildName = generatePrefixedElementName(elementChild),
        value = values.get(elementChild);

      // An attribute cannot hold element content; written as an object it becomes an <@_...> tag, which is not XML.
      if (elementChildName.startsWith('@') && elementChild.isComplex) {
        continue;
      }
      if (!isPlanned || !values.has(elementChild)) {
        const childMultiplier = multiplier * (isPlanned ? counts.get(elementChild) : 1);
        value = this.addTypeLabel(elementChild, elementChild.isComplex ?
          this.createContent(elementChild, childMultiplier) :
          this.getSampleValue(elementChild), childMultiplier);
        values.set(elementChild, value);
      }
      if (messageJSObject && messageJSObject[ORDERED_CHILDREN] && !elementChildName.startsWith('@')) {
        messageJSObject[ORDERED_CHILDREN].push({ [elementChildName]: value });
      }
      else if (isPlanned && elementChildName === previousName && messageJSObject &&
        messageJSObject[elementChildName] !== undefined) {
        messageJSObject[elementChildName] = [].concat(messageJSObject[elementChildName], [value]);
      }
      else {
        this.assignPropertyValue(messageJSObject, elementChildName, value);
      }
      previousName = elementChildName;
      if (!visitedElements.has(elementChild)) {
        messageParametersQueue.push(elementChild);
        // Outside a plan the tree's own entry is filled, as before, so a duplicate written over it stays empty.
        createdJavascriptObjectQueue.push(isPlanned && !isAttribute(elementChild) ? value :
          messageJSObject[elementChildName]);
        visitedElements.add(elementChild);
      }
    }
  }

  /**
   * Returns the children of an element in the order a sample writes them, with the copies of repeating particles
   * @param {Element} element the element
   * @param {number} multiplier how many times the element itself is written
   * @returns {Array} the attributes, then the element children; element.children itself when there is no plan
   */
  getChildOccurrences(element, multiplier) {
    const children = element.children,
      plan = element.childOccurrences,
      allowed = Math.max(1, Math.floor(MAX_COPIES / multiplier)),
      counts = {};
    if (!Array.isArray(plan) || !Array.isArray(children)) {
      return children;
    }
    return children.filter(isAttribute).concat(plan.filter((index) => {
      counts[index] = (counts[index] || 0) + 1;
      return counts[index] <= allowed;
    }).map((index) => { return children[index]; }).filter(Boolean));
  }

  /**
   * Creates the value of a complex element, an object that keeps its children in order when a name comes back
   * after another one
   * @param {Element} element the element
   * @param {number} multiplier how many times the element is written
   * @returns {object} the empty value
   */
  createContent(element, multiplier) {
    const content = {},
      occurrences = this.getChildOccurrences(element, multiplier),
      // Without a plan a name that comes back collapses into one key, as it always has.
      names = occurrences !== element.children ? occurrences.filter((child) => {
        return !isAttribute(child);
      }).map(generatePrefixedElementName) : [];
    if (names.some((name, index) => {
      return index > 0 && name !== names[index - 1] && names.indexOf(name) < index;
    })) {
      content[ORDERED_CHILDREN] = [];
    }
    this.multipliers.set(content, multiplier);
    return content;
  }

  /**
   * Initializes the parent in the soap messages
   * @param {object} messageParent the first object in the message
   * @param {object} messageJSObject the object assign parent property
   * @param {string} createdJSOBjectReference  the actual property in the object to assign
   * @param {Set} visitedElements  visited elements in message
   * @returns {object} createdJSOBjectReference updated
   */
  processMessageParent(messageParent, messageJSObject, createdJSOBjectReference, visitedElements) {
    const messageParentName = generatePrefixedElementName(messageParent),
      needsNsDeclaration = messageParent.nsPrefix && messageParentName.startsWith(messageParent.nsPrefix + ':'),
      tnsKey = `${this.parserAttributePlaceHolder}xmlns` +
        (needsNsDeclaration ? `:${messageParent.nsPrefix}` : '');

    if (messageParent.isComplex) {
      messageJSObject[messageParentName] = this.createContent(messageParent, 1);
      createdJSOBjectReference = messageJSObject[messageParentName];
      if (messageParent.namespace) {
        messageJSObject[messageParentName][tnsKey] = messageParent.namespace;
      }
    }
    else if (messageParent.namespace && messageParent.namespace !== '') {
      messageJSObject[messageParentName] = {};
      messageJSObject[messageParentName]['#text'] = this.getSampleValue(messageParent);
      messageJSObject[messageParentName][tnsKey] = messageParent.namespace;
    }
    else {
      messageJSObject[messageParentName] = this.getSampleValue(messageParent);
    }

    visitedElements.add(messageParent);
    return createdJSOBjectReference;
  }

  /**
   * Allocates the prefixes of the SOAP encoding labels of a message (xsi, xsd, soapenc and the prefixes of the
   * named types), avoiding those of the envelope and of the message's elements
   * @param {Element} root the root element of the message
   * @param {string} protocol the envelope prefix, soap or soap12
   * @returns {object} { prefixes: namespace to prefix, declarations: [prefix, namespace] to write on the root }
   */
  getTypeLabelPrefixes(root, protocol) {
    const taken = new Map([[protocol, null]]),
      declaredByElements = new Set(),
      typeNamespaces = new Map(),
      visited = new Set(),
      pending = [root],
      prefixes = new Map(),
      declarations = [];
    RESERVED_PREFIXES.forEach((prefix) => { taken.set(prefix, null); });
    while (pending.length > 0) {
      const element = pending.shift();
      if (!element || typeof element !== 'object' || visited.has(element)) {
        continue;
      }
      visited.add(element);
      let writtenPrefix = getQNamePrefix(generatePrefixedElementName(element).replace(/^@/, '')),
        // An array's label names its members' type (SOAP 1.1 section 5.4.2), not its own.
        type = element.soapArray ? element.soapArray.itemType : element.xsdType;
      // As declareNestedPrefixes does, only a prefix an element or attribute is written with is declared for it.
      if (writtenPrefix && !taken.has(writtenPrefix)) {
        const isDeclared = writtenPrefix === element.nsPrefix && typeof element.namespace === 'string';
        taken.set(writtenPrefix, isDeclared ? element.namespace : null);
        if (isDeclared) {
          declaredByElements.add(writtenPrefix);
        }
      }
      if (!isAttribute(element) && element.type !== ERROR_ELEMENT_IDENTIFIER && type &&
        typeof type.namespace === 'string' && !typeNamespaces.has(type.namespace)) {
        typeNamespaces.set(type.namespace, type.prefix);
      }
      pending.push(...(Array.isArray(element.children) ? element.children : []));
    }
    [...ENCODING_PREFIXES.keys()].concat([...typeNamespaces.keys()]).forEach((namespace) => {
      if (prefixes.has(namespace)) {
        return;
      }
      const preferred = ENCODING_PREFIXES.get(namespace) || typeNamespaces.get(namespace) || 'ns',
        bound = [...taken.keys()].find((candidate) => { return taken.get(candidate) === namespace; });
      let prefix = preferred;
      if (taken.has(preferred) && taken.get(preferred) !== namespace) {
        prefix = bound;
        for (let index = 1; prefix === undefined; index++) {
          prefix = taken.has(preferred + index) ? undefined : preferred + index;
        }
      }
      taken.set(prefix, namespace);
      if (!declaredByElements.has(prefix)) {
        declarations.push([prefix, namespace]);
        declaredByElements.add(prefix);
      }
      prefixes.set(namespace, prefix);
    });
    return { prefixes, declarations };
  }

  /**
   * Writes on the root of an encoded message its encodingStyle, the declarations of the label prefixes and its own
   * type label
   * @param {Element} root the root element of the message
   * @param {object} messageJSObject the generated message
   * @param {string} protocol the envelope prefix, soap or soap12
   * @returns {undefined} nothing
   */
  declareEncoding(root, messageJSObject, protocol) {
    const name = generatePrefixedElementName(root);
    if (!messageJSObject[name] || typeof messageJSObject[name] !== 'object') {
      messageJSObject[name] = { '#text': messageJSObject[name] };
    }
    let rootObject = messageJSObject[name];
    rootObject[`${this.parserAttributePlaceHolder}${protocol}:encodingStyle`] = root.encodingStyle;
    this.typeLabels.declarations.forEach(([prefix, namespace]) => {
      rootObject[`${this.parserAttributePlaceHolder}xmlns:${prefix}`] = namespace;
    });
    Object.assign(rootObject, this.getTypeLabel(root, 1));
  }

  /**
   * Returns the value of an element of an encoded message with its xsi:type (SOAP 1.1 section 5)
   * @param {Element} element the element
   * @param {*} value its value, an object for a complex element
   * @param {number} multiplier how many times the element is written
   * @returns {*} the value, an object with the label and the value as text for a simple element
   */
  addTypeLabel(element, value, multiplier) {
    const label = this.typeLabels && !isAttribute(element) ? this.getTypeLabel(element, multiplier) : {};
    if (Object.keys(label).length === 0) {
      return value;
    }
    return element.isComplex && value && typeof value === 'object' ?
      Object.assign(value, label) :
      { '#text': value, ...label };
  }

  /**
   * Returns the SOAP encoding attributes of an element: xsi:type, and soapenc:arrayType for an array, whose size
   * is the number of members written (SOAP 1.1 section 5.4.2)
   * @param {Element} element the element
   * @param {number} multiplier how many times the element is written
   * @returns {object} the attributes, empty when the type is not known
   */
  getTypeLabel(element, multiplier) {
    const prefixes = this.typeLabels.prefixes,
      attribute = this.parserAttributePlaceHolder,
      xsiType = `${attribute}${prefixes.get(XSI_NAMESPACE)}:type`,
      soapEncoding = prefixes.get(SOAP_ENCODING_NAMESPACE),
      getQName = (type) => {
        return type && prefixes.has(type.namespace) ? `${prefixes.get(type.namespace)}:${type.local}` : undefined;
      },
      getRank = (dimensions) => { return '[' + ','.repeat(dimensions - 1) + ']'; },
      typeName = getQName(element.xsdType);
    if (element.type === ERROR_ELEMENT_IDENTIFIER) {
      return {};
    }
    if (element.soapArray) {
      const { itemType, ranks, dimensions } = element.soapArray,
        itemName = getQName(itemType),
        occurrences = this.getChildOccurrences(element, multiplier),
        members = (Array.isArray(occurrences) ? occurrences : []).filter((child) => { return !isAttribute(child); }),
        // The members are written flat, so the other dimensions must be 1 for the size to count them.
        size = [members.length].concat(new Array(dimensions - 1).fill(1)).join(',');
      return itemName ? {
        [xsiType]: `${soapEncoding}:Array`,
        [`${attribute}${soapEncoding}:arrayType`]: `${itemName}${ranks.map(getRank).join('')}[${size}]`
      } : { [xsiType]: `${soapEncoding}:Array` };
    }
    return typeName ? { [xsiType]: typeName } : {};
  }

  /**
   * Returns the sample value of a simple element or attribute, escaped for XML, or the placeholder naming what is
   * missing
   * @param {object} element the WSDL element
   * @returns {*} the value
   */
  getSampleValue(element) {
    const builtInPart = BOUNDED_PART_TYPES.includes(element.builtIn) ? element.builtIn : undefined;
    let value;
    if (typeof element.valueConstraint === 'string' && element.type !== ERROR_ELEMENT_IDENTIFIER) {
      value = element.valueConstraint;
    }
    else if (builtInPart) {
      const bounds = {};
      builtInTypes[builtInPart]({}, bounds, {});
      value = getValueExample({ ...element, minimum: bounds.minimum, maximum: bounds.maximum });
    }
    else if (element.type !== ERROR_ELEMENT_IDENTIFIER) {
      value = getValueExample(element);
    }
    else {
      // The reference comes from a QName attribute, so it is escaped in case the WSDL itself is malformed.
      return ELEMENT_NOT_FOUND + ' ' + escapeXML(String(element.missingReference || element.name), true);
    }
    return escapeXML(value, isAttribute(element));
  }

  /**
   * Declares, on the message's root element, every other prefix its fields use, such as the prefix of a
   * type imported from another schema
   * @param {object} soapMessageParent the root element of the message
   * @param {object} messageJSObject the generated message
   * @returns {undefined} nothing
   */
  declareNestedPrefixes(soapMessageParent, messageJSObject) {
    const rootObject = messageJSObject[generatePrefixedElementName(soapMessageParent)],
      visited = new Set(),
      pending = [...(soapMessageParent.children || [])];
    if (!rootObject || typeof rootObject !== 'object') {
      return;
    }
    while (pending.length > 0) {
      const element = pending.shift();
      if (!element || visited.has(element)) {
        continue;
      }
      visited.add(element);
      let prefixedName = generatePrefixedElementName(element),
        declaration = `${this.parserAttributePlaceHolder}xmlns:${element.nsPrefix}`,
        namespace = typeof element.namespace === 'string' ? element.namespace : undefined;
      // A root of an unqualified form is written with a default namespace, so its own prefix may be undeclared.
      if (element.nsPrefix && namespace &&
        prefixedName.replace(/^@/, '').startsWith(element.nsPrefix + ':') && !(declaration in rootObject)) {
        rootObject[declaration] = namespace;
      }
      pending.push(...(element.children || []));
    }
  }

  /**
   * Assigns a value to a given property
   * @param {object} jObj the object to be modified
   * @param {string} property  the property name to assign
   * @param {*} value  the value to assign
   * @returns {*} nothing
   */
  assignPropertyValue(jObj, property, value) {
    let fixedAttributeName = '';
    if (property.startsWith('@')) {
      fixedAttributeName = property.replace('@', this.parserAttributePlaceHolder);
    }
    else {
      fixedAttributeName = property;
    }

    if (jObj && typeof jObj === 'object') {
      jObj[fixedAttributeName] = value;
    }
  }

}

module.exports = {
  SOAPBody,
  MAX_COPIES
};
