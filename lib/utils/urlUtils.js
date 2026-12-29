/**
 * get protocol and host from a given url
 * @param {string} url the url we want to get protocol and host
 * @returns {object} an object with protocol and host
 */
function getProtocolAndHost(url) {
  const urlSplitted = url.split('//'),
    hasProtocol = urlSplitted.length > 1,
    getHost = (pathWithoutProtocol) => {
      const pathSplitted = pathWithoutProtocol.split('/');
      return pathSplitted[0];
    };
  let protocol = hasProtocol ? `${urlSplitted[0]}//` : '',
    host = hasProtocol ? getHost(urlSplitted[1]) : getHost(urlSplitted[0]);
  return {
    protocol,
    host
  };
}

/**
 * get the rest of the url lesss protocol and host
 * @param {Array} pathWithoutProtocol splitted url array
 * @returns {object} an object with protocol and host
 */
function getRestOfURL(pathWithoutProtocol) {
  const pathSplitted = pathWithoutProtocol.split('/');
  pathSplitted.shift();
  return pathSplitted.join('/');
}

/**
 * get the rest of the url lesss protocol and host
 * @param {string} url the url we want to get protocol and host
 * @returns {object} an object with protocol and host
 */
function getAllButProtocolAndHost(url) {
  const urlSplitted = url.split('//'),
    hasProtocol = urlSplitted.length > 1;
  let rest = hasProtocol ? getRestOfURL(urlSplitted[1]) : getRestOfURL(urlSplitted[0]);
  return rest;
}

/**
 * Decodes the url from an xml compliant string uri
 * @param {string} url the url
 * @returns {string} the decoded url
 */
function decodeFromXML(url) {
  if (url === undefined || url === null || url === '') {
    return '';
  }

  const regexAmpersand = new RegExp('&amp;', 'g'),
    regexLessThan = new RegExp('&lt;', 'g'),
    regexGreaterThan = new RegExp('&gt;', 'g'),
    regexApostrophe = new RegExp('&apos;', 'g'),
    regexQuote = new RegExp('&quot;', 'g');
  url = url.replace(regexAmpersand, '&')
    .replace(regexLessThan, '<')
    .replace(regexGreaterThan, '>')
    .replace(regexApostrophe, '\'')
    .replace(regexQuote, '"');

  return url;

}

/**
 * Whether an endpoint address has a URI scheme other than http or https, e.g. jms:, net.tcp: or mailto:
 * An address without a scheme, such as a placeholder or a relative path, is not one.
 * @param {string} url the address
 * @returns {boolean} true when the address names a scheme that is not http or https
 */
function isNonHTTPAddress(url) {
  // A colon followed by a digit is a host:port, so "localhost:8080/x" is not read as the scheme "localhost".
  const match = typeof url === 'string' ? (/^([a-z][a-z0-9+.-]*):(?!\d)/i).exec(url.trim()) : null;
  return Boolean(match) && !['http', 'https'].includes(match[1].toLowerCase());
}

module.exports = {
  getProtocolAndHost,
  getAllButProtocolAndHost,
  decodeFromXML,
  isNonHTTPAddress
};
