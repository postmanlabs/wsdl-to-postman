const expect = require('chai').expect,
  { getDocumentationStringFromNode } = require('../../../lib/WsdlParserCommon'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getRequestUrl,
    getBodyContent,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  PING_BODY = '    <tns:Ping xmlns:tns="urn:t">string</tns:Ping>',
  LEAKED_ERROR = 'Cannot get documentation';

/**
 * Returns the collection description of a v3 or v2.1 collection
 * @param {object} collection the collection
 * @returns {string} the description text, undefined when absent
 */
function getDescription(collection) {
  if (collection.$kind) {
    return collection.description;
  }
  return collection.info.description ? collection.info.description.content : undefined;
}

/**
 * Returns the description of a v3 or v2.1 request
 * @param {object} request the request item
 * @returns {string} the description text, undefined when absent
 */
function getRequestDescription(request) {
  if (request.$kind) {
    return request.description;
  }
  return request.request.description ? request.request.description.content : undefined;
}

/**
 * Converts a repro and returns the parts the tests check
 * @param {string} fileName the repro file name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { status, result, collection, requests }
 */
async function convert(fileName, requestType) {
  const { status, result } = await convertWsdl(readRepro(fileName), { requestType }),
    collection = result ? getCollection(result) : undefined;
  return { status, result, collection, requests: collection ? getRequests(collection) : [] };
}

/**
 * Tells what an absent description looks like in a mode: no v3 key, an empty v2.1 content
 * @param {string} requestType SOAP or HTTP
 * @returns {string} the expected description
 */
function noDescription(requestType) {
  return requestType === 'SOAP' ? undefined : '';
}

describe('Issue 62: documentation that is not plain text', function() {
  MODES.forEach((requestType) => {
    it(`converts a numeric service documentation (${requestType})`, async function() {
      const { status, collection, requests } = await convert('i62.wsdl', requestType);
      expect(status.result).to.equal(true);
      expect(getDescription(collection)).to.equal('2024');
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['Ping']);
      expect(getRequestUrl(requests[0])).to.equal('{{PBaseUrl}}/ping');
      expect(getBodyContent(getRequestBody(requests[0]))).to.equal(PING_BODY);
    });

    it(`converts an element-only service documentation, with no description (${requestType})`, async function() {
      const { status, collection, requests } = await convert('i62-serviceElementOnly.wsdl', requestType);
      expect(status.result).to.equal(true);
      expect(getDescription(collection)).to.equal(noDescription(requestType));
      expect(requests).to.have.length(1);
    });

    it(`keeps a boolean-looking service documentation with attributes as text (${requestType})`, async function() {
      const { collection } = await convert('i62-serviceBoolean.wsdl', requestType);
      expect(getDescription(collection)).to.equal('true');
    });

    it(`keeps the leading zeros of a numeric definitions documentation (${requestType})`, async function() {
      const { collection } = await convert('i62-definitions007.wsdl', requestType);
      expect(getDescription(collection)).to.equal('007');
    });

    it(`keeps a numeric operation documentation (${requestType})`, async function() {
      const { requests } = await convert('i62-operation42.wsdl', requestType);
      expect(getRequestDescription(requests[0])).to.equal('42');
    });

    it(`converts numeric and element-only documentation at every WSDL 1.1 level (${requestType})`,
      async function() {
        const { status, collection, requests } = await convert('i62-everyLevel.wsdl', requestType);
        expect(status.result).to.equal(true);
        // A repeated documentation element gives its first entry.
        expect(getDescription(collection)).to.equal('1.0');
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['Ping']);
        expect(getRequestDescription(requests[0])).to.equal('false');
        expect(getRequestUrl(requests[0])).to.equal('{{PBaseUrl}}/ping');
        expect(getBodyContent(getRequestBody(requests[0]))).to.equal(PING_BODY);
      });

    it(`converts numeric and element-only documentation at every WSDL 2.0 level (${requestType})`,
      async function() {
        const service = await convert('i62-wsdl20.wsdl', requestType),
          description = await convert('i62-wsdl20-description.wsdl', requestType);
        expect(getDescription(service.collection)).to.equal('2024');
        expect(getDescription(description.collection)).to.equal('007');
        [service, description].forEach(({ requests }) => {
          expect(requests.map((request) => { return request.name; })).to.deep.equal(['opCheckAvailability']);
          expect(getRequestDescription(requests[0])).to.equal('42');
        });
      });

    ['sap-ZWSFIFYKZV1.wsdl', 'sap-ListerFournisseurs.wsdl'].forEach((fileName) => {
      it(`gives the element-only SAP documentation no description (${fileName}, ${requestType})`,
        async function() {
          const collection = getCollection((await convertCorpus(fileName, { requestType })).result);
          expect(getDescription(collection)).to.equal(noDescription(requestType));
          expect(JSON.stringify(collection)).to.not.include(LEAKED_ERROR);
        });
    });
  });

  it('omits the v3 description key for element-only documentation (SOAP)', async function() {
    expect((await convert('i62-serviceElementOnly.wsdl', 'SOAP')).collection).to.not.have.property('description');
    expect(getCollection((await convertCorpus('sap-ZWSFIFYKZV1.wsdl')).result)).to.not.have.property('description');
  });

  it('reports no warning and leaks no error for any documentation repro (SOAP)', async function() {
    for (const fileName of ['i62.wsdl', 'i62-serviceElementOnly.wsdl', 'i62-serviceBoolean.wsdl',
      'i62-definitions007.wsdl', 'i62-operation42.wsdl', 'i62-everyLevel.wsdl', 'i62-wsdl20.wsdl',
      'i62-wsdl20-description.wsdl']) {
      const { result, collection } = await convert(fileName, 'SOAP');
      expect(result.warnings).to.deep.equal([]);
      expect(JSON.stringify(collection)).to.not.include(LEAKED_ERROR);
    }
  });

  it('getDocumentationStringFromNode never throws', function() {
    const nodes = [{ 'sidl:sidl': {} }, 7, true, null, { '#text': 'Ping', __cdata: '<raw>' }, { __cdata: ['a', 'b'] }];
    expect(nodes.map(getDocumentationStringFromNode)).to.deep.equal(['', '7', 'true', '', 'Ping <raw>', 'a b']);
  });

  it('getDocumentationStringFromNode reads the first of repeated documentation and drops line breaks', function() {
    expect(getDocumentationStringFromNode([{ '#text': '1', '@_xml:lang': 'en' }, '2'])).to.equal('1');
    expect(getDocumentationStringFromNode(undefined)).to.equal('');
    expect(getDocumentationStringFromNode({ '#text': 'a\nb' })).to.equal('ab');
  });

  ['i62.wsdl', 'i62-everyLevel.wsdl', 'i62-wsdl20.wsdl'].forEach((fileName) => {
    it(`generates requests that validate (${fileName})`, async function() {
      const validation = await validateConversion([{ fileName: '/s.wsdl', content: readRepro(fileName) }]);
      expect(validation.missing).to.deep.equal([]);
      validation.endpoints.forEach((endpoint) => {
        expect(endpoint.mismatches).to.deep.equal([]);
        endpoint.responses.forEach((mismatches) => { expect(mismatches).to.deep.equal([]); });
      });
    });
  });
});
