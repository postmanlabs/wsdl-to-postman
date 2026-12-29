const
  {
    SOAPBody
  } = require('./SOAPBody'),
  {
    Cache
  } = require('./Cache'),
  {
    SOAPHeader
  } = require('./SOAPHeader'),
  {
    hash
  } = require('./textUtils'),
  envelopeName =
    ':Envelope',
  bodyName =
    ':Body',
  headerName =
    ':Header',
  xmlHeader = '<?xml version="1.0" encoding="utf-8"?>\n',
  UserError = require('../UserError'),
  { ORDERED_CHILDREN } = require('../XMLParser'),
  {
    EMPTY_ELEMENT_BY_DEFAULT,
    BODY_FRAGMENT,
    SOAP12_PROTOCOL
  } = require('../constants/processConstants'),
  { getQNameLocal } = require('./XMLParsedUtils');


class SOAPMessageHelper {

  constructor() {
    this.cache = new Cache();
  }

  /**
   * calculates the compound key
   * @param {object} rootParametersElement root element in message
   * @param {object} headerInfo the found information for the soap header
   * @param {string} protocol could be either soap or soap12
   * @param {function} concatString function to concatenate strings
   * @param {array} headers the header blocks of the message
   * @returns {string} the compound key
   */
  getCompundKey(rootParametersElement, headerInfo, protocol, concatString, headers) {
    // Every input that shapes the envelope is in the key, else operations sharing a body element share headers.
    // Inputs that write no header are left out, so their envelopes still share one entry.
    const securityInfo = !headerInfo || headerInfo.length === 0 ? undefined : headerInfo,
      headerBlocks = Array.isArray(headers) && headers.length > 0 ? headers : undefined;
    return concatString(JSON.stringify(rootParametersElement),
      concatString(JSON.stringify(securityInfo), concatString(JSON.stringify(protocol), JSON.stringify(headerBlocks))));
  }

  /**
   * concatenates two strings
   * @param {string} stringA the first string to concatenate
   * @param {string} stringB the second string to concatenate
   * @returns {string} the hashed for this input
   */
  concatString(stringA, stringB) {
    return stringA + stringB;
  }

  /**
   * hashes and input into a sha1 base64
   * @param {object} rootParametersElement root element in message
   * @param {object} headerInfo the found information for the soap header
   * @param {string} protocol could be either soap or soap12
   * @param {function} getCompundKey function to calculate the compund key
   * @param {function} concatString function to concatenate strings
   * @param {array} headers the header blocks of the message
   * @returns {string} the hashed for this input
   */
  getHashedKey(rootParametersElement, headerInfo, protocol, getCompundKey, concatString, headers) {
    return hash(getCompundKey(rootParametersElement, headerInfo, protocol, concatString, headers), 'sha1',
      'base64');
  }

  /**
   * Generates the body message from a nodeElement
   * @param {Element} rootParametersElement node taken from parsedXml
   * @param {Element} headerInfo node taken from parsedXml
   * @param {string} protocol Protocol being used
   * @param {Object} xmlParser the xml parser for the process
   * @param {array} headers the headers for the soap body
   * @returns {string} the rootParametersElement in xml string
   */
  convertInputToMessage(rootParametersElement, headerInfo, protocol, xmlParser, headers) {
    let envelopeAndProtocol = protocol + envelopeName,
      jObj = {},
      headerElement = {},
      bodyAndProtocol = protocol + bodyName,
      resultMessage = '',
      cacheKey = this.getHashedKey(rootParametersElement, headerInfo, protocol, this.getCompundKey,
        this.concatString, headers),
      headerAndProtocol = protocol + headerName,
      cachedElement = this.cache.getFromCache(cacheKey);
    if (cachedElement) {
      return cachedElement;
    }
    jObj[envelopeAndProtocol] = {};
    jObj[envelopeAndProtocol][`${xmlParser.attributePlaceHolder}xmlns:` + protocol] =
      this.getSOAPNamespaceFromProtocol(protocol);
    if (rootParametersElement && rootParametersElement.type === EMPTY_ELEMENT_BY_DEFAULT) {
      return '';
    }
    const soapParametersUtils = new SOAPBody(xmlParser),
      soapHeaderUtils = new SOAPHeader(xmlParser);

    if (headers && Array.isArray(headers) && headers.length > 0) {
      const written = new Set();
      // A header block declared twice is still one block; blocks that only share a name are each written.
      headerElement = this.getChildrenContent(headers.map((header) => {
        return this.markMustUnderstand(soapParametersUtils.create(header, protocol), header, protocol, xmlParser);
      }).filter((block) => {
        const xml = this.parseObjectToXML(block, xmlParser),
          isNew = !written.has(xml);
        written.add(xml);
        return isNew;
      }).concat([soapHeaderUtils.create(headerInfo, protocol) || {}]));

      if (Object.keys(headerElement).length > 0 || headerElement[ORDERED_CHILDREN]) {
        jObj[envelopeAndProtocol][headerAndProtocol] = headerElement;
      }
    }
    else {
      jObj[envelopeAndProtocol][headerAndProtocol] = soapHeaderUtils.create(headerInfo, protocol);
    }
    jObj[envelopeAndProtocol][bodyAndProtocol] = rootParametersElement && rootParametersElement.type === BODY_FRAGMENT ?
      this.createBodyFragment(rootParametersElement, soapParametersUtils, protocol) :
      soapParametersUtils.create(rootParametersElement, protocol);

    resultMessage = xmlHeader + this.parseObjectToXML(jObj, xmlParser);
    this.cache.addToCache(cacheKey, resultMessage);
    return resultMessage;
  }

  /**
   * Generates the envelope of a fault raised while processing a header block: the header fault element in Header and
   * a Fault without detail, which must not carry header errors (SOAP 1.1 section 4.4)
   * @param {Element} headerFaultElement the soap:headerfault element
   * @param {string} protocol soap or soap12, the envelope prefix
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {string} the fault envelope
   */
  convertHeaderFaultToMessage(headerFaultElement, protocol, xmlParser) {
    return this.convertFaultToMessage({ protocol, isSenderFault: true, headerElement: headerFaultElement,
      reason: `${getQNameLocal(String(headerFaultElement.name))} fault` }, xmlParser);
  }

  /**
   * Generates a fault envelope, in the SOAP 1.1 or SOAP 1.2 Fault structure
   * @param {object} fault { protocol, isSenderFault, reason, headerElement, detailElement }: soap or soap12, whether
   *  the sender is at fault (Client or Sender) rather than the receiver (Server or Receiver), the fault string, the
   *  element written in Header and the element written as detail, each left out when undefined
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {string} the fault envelope
   */
  convertFaultToMessage({ protocol, isSenderFault, reason, headerElement, detailElement }, xmlParser) {
    const attribute = xmlParser.attributePlaceHolder,
      isSOAP12 = protocol === SOAP12_PROTOCOL,
      soapBody = new SOAPBody(xmlParser),
      fault = isSOAP12 ?
        {
          [`${protocol}:Code`]: { [`${protocol}:Value`]: `${protocol}:${isSenderFault ? 'Sender' : 'Receiver'}` },
          [`${protocol}:Reason`]: { [`${protocol}:Text`]: { [`${attribute}xml:lang`]: 'en', '#text': reason } }
        } :
        {
          faultcode: `${protocol}:${isSenderFault ? 'Client' : 'Server'}`,
          faultstring: reason
        },
      envelope = { [`${attribute}xmlns:${protocol}`]: this.getSOAPNamespaceFromProtocol(protocol) };
    if (detailElement !== undefined) {
      fault[isSOAP12 ? `${protocol}:Detail` : 'detail'] = soapBody.create(detailElement, protocol);
    }
    if (headerElement !== undefined) {
      envelope[protocol + headerName] = soapBody.create(headerElement, protocol);
    }
    envelope[protocol + bodyName] = { [`${protocol}:Fault`]: fault };
    return xmlHeader + this.parseObjectToXML({ [protocol + envelopeName]: envelope }, xmlParser);
  }

  /**
   * Creates the content of a Body that holds its elements as siblings, each written as a message root
   * @param {Element} fragment the BODY_FRAGMENT element
   * @param {SOAPBody} soapParametersUtils the body writer
   * @param {string} protocol soap or soap12, the envelope prefix
   * @returns {object} the Body content
   */
  createBodyFragment(fragment, soapParametersUtils, protocol) {
    return this.getChildrenContent(fragment.children.map((child) => {
      return soapParametersUtils.create(child, protocol);
    }));
  }

  /**
   * Creates the content of an envelope child that holds several created elements as siblings, in order
   * @param {Array} createdElements the objects SOAPBody created, each keyed by its element names
   * @returns {object} the content
   */
  getChildrenContent(createdElements) {
    const entries = createdElements.reduce((all, created) => {
        return all.concat(Object.keys(created).map((name) => { return { [name]: created[name] }; }));
      }, []),
      names = entries.map((entry) => { return Object.keys(entry)[0]; });
    // Two parts or header blocks can be written with the same name; as object keys the second would replace the
    // first.
    if (new Set(names).size < names.length) {
      return { [ORDERED_CHILDREN]: entries };
    }
    return Object.assign({}, ...entries);
  }

  /**
   * Adds the envelope's mustUnderstand attribute to a header block whose binding requires it
   * @param {object} headerBlock the header block SOAPBody created, keyed by its element name
   * @param {Element} header the header element, mustUnderstand set by the binding
   * @param {string} protocol soap or soap12, the envelope prefix
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {object} the header block
   */
  markMustUnderstand(headerBlock, header, protocol, xmlParser) {
    if (!header.mustUnderstand) {
      return headerBlock;
    }
    const attribute = `${xmlParser.attributePlaceHolder}${protocol}:mustUnderstand`;
    return Object.keys(headerBlock).reduce((marked, name) => {
      const content = headerBlock[name];
      marked[name] = content !== null && typeof content === 'object' ?
        { ...content, [attribute]: '1' } :
        { '#text': content, [attribute]: '1' };
      return marked;
    }, {});
  }

  /**
   * Determines the url of the named protocol depending on the protocol name
   * @param {string} protocol  the name of the protocol to look up for
   * @returns {string} url the url default the one for soap
   */
  getSOAPNamespaceFromProtocol(protocol) {
    var urls = {
      'soap': 'http://schemas.xmlsoap.org/soap/envelope/',
      'soap12': 'http://www.w3.org/2003/05/soap-envelope',
      'default': 'http://schemas.xmlsoap.org/soap/envelope/'
    };
    return (urls[protocol] || urls.default);
  }

  /**
   * Takes a jsonObject and parses to xml
   * @param {object} jsonObject the object to convert into xml
   * @param {object} xmlParser the parser class to parse xml to object or vice versa
   * @returns {string} the xml representation of the object
   */
  parseObjectToXML(jsonObject, xmlParser) {
    if (jsonObject === null || jsonObject === undefined) {
      throw new UserError('Provided WSDL definition is invalid.');
    }
    let xml = xmlParser.parseObjectToXML(jsonObject);
    return xml;
  }

}

module.exports = {
  SOAPMessageHelper
};
