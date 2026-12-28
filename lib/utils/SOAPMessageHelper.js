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
  {
    EMPTY_ELEMENT_BY_DEFAULT
  } = require('../constants/processConstants');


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
      headers.forEach((header) => {
        headerElement = { ...headerElement,
          ...this.markMustUnderstand(soapParametersUtils.create(header, protocol), header, protocol, xmlParser) };
      });
      headerElement = { ...headerElement,
        ...soapHeaderUtils.create(headerInfo, protocol) };

      if (Object.keys(headerElement).length > 0) {
        jObj[envelopeAndProtocol][headerAndProtocol] = headerElement;
      }
    }
    else {
      jObj[envelopeAndProtocol][headerAndProtocol] = soapHeaderUtils.create(headerInfo, protocol);
    }
    jObj[envelopeAndProtocol][bodyAndProtocol] = soapParametersUtils.create(rootParametersElement,
      protocol);

    resultMessage = xmlHeader + this.parseObjectToXML(jObj, xmlParser);
    this.cache.addToCache(cacheKey, resultMessage);
    return resultMessage;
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
