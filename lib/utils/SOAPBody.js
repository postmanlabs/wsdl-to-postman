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
  } = require('../constants/processConstants');

/**
 * Class to map some element nodes into xml messages
 * for soap calls
 */
class SOAPBody {

  constructor(xmlParser) {
    this.parserAttributePlaceHolder = xmlParser.attributePlaceHolder;
  }

  /**
   * Takes a soap message parent object and
   * returns an object with all the populated information
   * @param {WSDLElement} soapMessageParent the soap Message Parent
   * @param {string} protocol  the protocol to implement the message default 'soap'
   * @returns {object} with the structure and values
   */
  create(soapMessageParent) {
    if (!soapMessageParent) {
      return {};
    }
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

    for (let childrenIndex = 0; childrenIndex < currentMessageParameter.children.length; childrenIndex++) {
      let elementChild = currentMessageParameter.children[childrenIndex],
        elementChildName = generatePrefixedElementName(elementChild);

      if (elementChild.isComplex) {
        this.assignPropertyValue(messageJSObject, elementChildName, {});
      }
      else {
        this.assignPropertyValue(messageJSObject, elementChildName, this.getSampleValue(elementChild));
      }
      if (!visitedElements.has(elementChild)) {
        messageParametersQueue.push(elementChild);
        createdJavascriptObjectQueue.push(messageJSObject[elementChildName]);
        visitedElements.add(elementChild);
      }
    }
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
      messageJSObject[messageParentName] = {};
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
   * Returns the sample value of a simple element or attribute, or the placeholder naming what is missing
   * @param {object} element the WSDL element
   * @returns {*} the value
   */
  getSampleValue(element) {
    if (element.type !== ERROR_ELEMENT_IDENTIFIER) {
      return getValueExample(element);
    }
    // The reference comes from a QName attribute, so it is escaped in case the WSDL itself is malformed.
    return ELEMENT_NOT_FOUND + ' ' + String(element.missingReference || element.name)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
      if (element.nsPrefix && element.nsPrefix !== soapMessageParent.nsPrefix && namespace &&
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
  SOAPBody
};
