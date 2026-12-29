const expect = require('chai').expect,
  { SOAPMessageHelper } = require('../../../lib/utils/SOAPMessageHelper'),
  { XMLParser } = require('../../../lib/XMLParser'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getBodyContent
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  SOAP_ENCODING = 'http://schemas.xmlsoap.org/soap/encoding/',
  // Each repro next to the same definition with its binding operations in the other order.
  SWAPPED_PAIRS = [
    ['i20.wsdl', 'i20-swapped.wsdl'],
    ['i20b.wsdl', 'i20-r14-swapped.wsdl'],
    ['i20b_2.wsdl', 'i20-header-cache11-swapped.wsdl'],
    ['i20-header-cache20.wsdl', 'i20-header-cache20-swapped.wsdl'],
    ['i20-attachments.wsdl', 'i20-attachments-swapped.wsdl']
  ];

/**
 * Converts a repro and returns its requests
 * @param {string} fileName the repro file name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<Array>} the requests
 */
async function getReproRequests(fileName, requestType) {
  const { result } = await convertWsdl(readRepro(fileName), { requestType });
  return getRequests(getCollection(result));
}

/**
 * Returns the request body of the request with a name
 * @param {Array} requests the requests
 * @param {string} name the request name
 * @returns {string} the body
 */
function getBodyByName(requests, name) {
  return getRequestBody(requests.find((request) => { return request.name === name; }));
}

/**
 * Returns the requests of a folder of a collection, v3 (items) or v2.1 (item)
 * @param {object} collection the collection
 * @param {string} folderName the folder name
 * @returns {Array} the requests
 */
function getFolderRequests(collection, folderName) {
  return getRequests((collection.items || collection.item).find((folder) => { return folder.name === folderName; }));
}

/**
 * Removes the XML declaration and the indentation of a generated envelope
 * @param {string} envelope the envelope text
 * @returns {string} the envelope on one line
 */
function compactEnvelope(envelope) {
  return envelope.replace(/^<\?xml[^>]*\?>\s*/, '').replace(/>\s+</g, '><').trim();
}

/**
 * Maps every request of a conversion to its request body and example bodies, by request name
 * @param {Array} requests the requests
 * @returns {object} name to { request, examples }
 */
function getBodiesByName(requests) {
  return requests.reduce((bodies, request) => {
    bodies[request.name] = {
      request: getRequestBody(request),
      examples: getExamples(request).map((example) => { return example.body; })
    };
    return bodies;
  }, {});
}

/**
 * Returns a minimal parsed element in namespace urn:k
 * @param {string} name the element local name
 * @returns {object} the element
 */
function createElement(name) {
  return { name, nsPrefix: 'tns', namespace: 'urn:k', elementFormDefault: true, isComplex: false, type: 'string',
    children: [] };
}

describe('Issue 20 envelope cache key covers every input that shapes the envelope', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('headers are not shared across operations (cache.wsdl)', async function () {
        const requests = await getReproRequests('i20.wsdl', requestType);
        expect(getBodyByName(requests, 'PublicPing')).to.not.include('soap:Header');
        expect(getBodyByName(requests, 'SecurePing')).to.include('<tns:Auth');
      });

      it('order independence (cache-swapped.wsdl)', async function () {
        const requests = await getReproRequests('i20-swapped.wsdl', requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['PublicPing', 'SecurePing']);
        expect(getBodyByName(requests, 'PublicPing')).to.not.include('soap:Header');
        expect(getBodyByName(requests, 'SecurePing')).to.include('<tns:Auth');
      });

      SWAPPED_PAIRS.forEach(([fileName, swappedFileName]) => {
        it(`${swappedFileName} gives every operation the output of ${fileName}`, async function () {
          const bodies = getBodiesByName(await getReproRequests(fileName, requestType)),
            swappedBodies = getBodiesByName(await getReproRequests(swappedFileName, requestType));
          expect(Object.keys(bodies)).to.have.lengthOf(2);
          expect(swappedBodies).to.deep.equal(bodies);
        });
      });

      it('soap:header does not leak to sibling operation (r14)', async function () {
        const requests = await getReproRequests('i20b.wsdl', requestType);
        expect(getBodyByName(requests, 'Echo')).to.include('<soap:Header>');
        expect(getBodyByName(requests, 'Echo2')).to.not.include('<soap:Header>');
      });

      ['i20b.wsdl', 'i20-r14-swapped.wsdl'].forEach((fileName) => {
        it(`each operation of ${fileName} has exactly the headers its binding declares`, async function () {
          const requests = await getReproRequests(fileName, requestType);
          expect(compactEnvelope(getBodyByName(requests, 'Echo'))).to.equal(
            '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Header>' +
            '<tns:EchoResponse xmlns:tns="urn:echo"><tns:text>string</tns:text></tns:EchoResponse></soap:Header>' +
            '<soap:Body><tns:EchoRequest xmlns:tns="urn:echo"><tns:text>string</tns:text></tns:EchoRequest>' +
            '</soap:Body></soap:Envelope>'
          );
          expect(compactEnvelope(getBodyByName(requests, 'Echo2'))).to.equal(
            '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
            '<tns:EchoRequest xmlns:tns="urn:echo"><tns:text>string</tns:text></tns:EchoRequest>' +
            '</soap:Body></soap:Envelope>'
          );
        });
      });

      ['i20b_2.wsdl', 'i20-header-cache11-swapped.wsdl'].forEach((fileName) => {
        it(`header does not leak to sibling operation, WSDL 1.1 (${fileName})`, async function () {
          const requests = await getReproRequests(fileName, requestType);
          expect(getBodyByName(requests, 'placeAnonymous')).to.equal(
            '<?xml version="1.0" encoding="utf-8"?>\n' +
            '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
            '  <soap:Body>\n' +
            '    <tns:order xmlns:tns="urn:acme">string</tns:order>\n' +
            '  </soap:Body>\n' +
            '</soap:Envelope>\n'
          );
          expect(getBodyByName(requests, 'placeSigned')).to.include('<tns:authToken');
        });
      });

      ['i20-header-cache20.wsdl', 'i20-header-cache20-swapped.wsdl'].forEach((fileName) => {
        it(`header does not leak to sibling operation, WSDL 2.0 (${fileName})`, async function () {
          const requests = await getReproRequests(fileName, requestType);
          expect(getBodyByName(requests, 'placeAnonymous')).to.not.include('soap:Header');
          expect(getBodyByName(requests, 'placeSigned')).to.include('<tns:authToken');
          expect(getBodyByName(requests, 'placeSigned')).to.include(
            '  <soap:Header>\n' +
            '    <tns:authToken xmlns:tns="urn:acme" soap:mustUnderstand="1">string</tns:authToken>\n' +
            '  </soap:Header>\n'
          );
        });
      });

      it('fixture headers-and-bindings: only Ping has the Auth header', async function () {
        const { result } = await convertCorpus('headers-and-bindings.wsdl', { requestType }),
          requests = getFolderRequests(getCollection(result), 'DocPort');
        ['Notify', 'Over', 'Attach'].forEach((name) => {
          const request = requests.find((candidate) => { return candidate.name === name; });
          expect(getRequestBody(request), name).to.not.include('<soap:Header>');
          expect(getRequestBody(request), name).to.not.include('<Auth');
          getExamples(request).forEach((example) => {
            expect(example.body, example.name).to.not.include('<soap:Header>');
          });
        });
        expect(getBodyByName(requests, 'Ping')).to.include('<Auth xmlns="urn:acme:svc">');
      });

      it('wcf MessageContractRequestReply responses do not inherit the request security header', async function () {
        const { result } = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' }),
          requests = getRequests(getCollection(result)).filter((request) => {
            return request.name === 'MessageContractRequestReply';
          });
        // One per port: basicHttpEndpoint is added (issue 49), the net.tcp ones are skipped (issue 51).
        expect(requests).to.have.lengthOf(9);
        requests.forEach((request) => {
          expect(getRequestBody(request)).to.include('wsse:Security');
          expect(getExamples(request)[0].body).to.not.include('wsse:Security');
        });
      });

      it('request, response and fault built from the same element do not share the policy header', async function () {
        const requests = await getReproRequests('i20-policy.wsdl', requestType),
          examples = getExamples(requests[0]);
        expect(getRequestBody(requests[0])).to.include('<wsse:Security soap:mustUnderstand="1"');
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['Echo response',
          'Echo fault - Data']);
        examples.forEach((example) => {
          expect(example.body, example.name).to.not.include('soap:Header');
          expect(getBodyContent(example.body), example.name).to.include('<tns:Data xmlns:tns="urn:p">');
        });
      });

      it('rpc operations sharing a message get the wrapper of their own soap:body', async function () {
        const { result } = await convertWsdl(readRepro('i20-rpc.wsdl'), { requestType }),
          collection = getCollection(result),
          getBodies = (folderName) => {
            const request = getFolderRequests(collection, folderName)[0];
            return {
              request: getBodyContent(getRequestBody(request)),
              response: getBodyContent(getExamples(request)[0].body)
            };
          },
          literal = getBodies('LiteralPort'),
          encoded = getBodies('EncodedPort'),
          other = getBodies('OtherNamespacePort'),
          encoding = `soap:encodingStyle="${SOAP_ENCODING}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
            `xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soapenc="${SOAP_ENCODING}"`;
        expect(literal.request).to.equal('    <rpc:Get xmlns:rpc="urn:r:literal">\n      <id>string</id>\n' +
          '    </rpc:Get>');
        expect(literal.response).to.equal('    <rpc:GetResponse xmlns:rpc="urn:r:literal:out">\n' +
          '      <id>string</id>\n    </rpc:GetResponse>');
        expect(encoded.request).to.equal(`    <rpc:Get xmlns:rpc="urn:r:encoded" ${encoding}>\n` +
          '      <id xsi:type="xsd:string">string</id>\n    </rpc:Get>');
        expect(encoded.response).to.equal(`    <rpc:GetResponse xmlns:rpc="urn:r:encoded" ${encoding}>\n` +
          '      <id xsi:type="xsd:string">string</id>\n    </rpc:GetResponse>');
        expect(other.request).to.equal('    <rpc:Get xmlns:rpc="urn:r:other">\n      <id>string</id>\n' +
          '    </rpc:Get>');
        expect(other.response).to.equal('    <rpc:GetResponse xmlns:rpc="urn:r:other">\n' +
          '      <id>string</id>\n    </rpc:GetResponse>');
      });
    });
  });

  ['i20-attachments.wsdl', 'i20-attachments-swapped.wsdl'].forEach((fileName) => {
    it(`operations sharing a message keep their own attachment parts out of the envelope (${fileName})`,
      async function () {
        const requests = await getReproRequests(fileName, 'SOAP'),
          upload = getBodyContent(getBodyByName(requests, 'Upload')),
          uploadInline = getBodyContent(getBodyByName(requests, 'UploadInline'));
        expect(upload).to.include('<tns:Meta xmlns:tns="urn:a">');
        expect(upload).to.not.include('Doc');
        // Without attachments both parts are written, as siblings under Body (issue 24).
        expect(uploadInline).to.include('<tns:Doc xmlns:tns="urn:a">string</tns:Doc>');
      });
  });
});

describe('Issue 20 WSDL 2.0 wsoap:header (minimal W20-SOAP-HEADER-IGNORED)', function () {
  MODES.forEach((requestType) => {
    it(`${requestType} mode: mustUnderstand="1" is written, false or absent writes no attribute`, async function () {
      const repro = readRepro('i20-header-cache20.wsdl'),
        convert = async (content) => {
          const { result } = await convertWsdl(content, { requestType });
          return getBodyByName(getRequests(getCollection(result)), 'placeSigned');
        },
        withOne = await convert(repro.replace('mustUnderstand="true"', 'mustUnderstand="1"')),
        withFalse = await convert(repro.replace('mustUnderstand="true"', 'mustUnderstand="false"')),
        withoutAttribute = await convert(repro.replace(' mustUnderstand="true"', ''));
      expect(withOne).to.include('<tns:authToken xmlns:tns="urn:acme" soap:mustUnderstand="1">string</tns:authToken>');
      [withFalse, withoutAttribute].forEach((body) => {
        expect(body).to.include('  <soap:Header>\n    <tns:authToken xmlns:tns="urn:acme">string</tns:authToken>\n');
      });
    });

    it(`${requestType} mode: whttp:header of an HTTP binding is not a SOAP header block`, async function () {
      const content = readRepro('i20-header-cache20.wsdl')
          .replace('xmlns:wsoap="http://www.w3.org/ns/wsdl/soap"',
            'xmlns:wsoap="http://www.w3.org/ns/wsdl/soap" xmlns:whttp="http://www.w3.org/ns/wsdl/http"')
          .replace('  <service name="svc"',
            '  <binding name="hb" interface="tns:pt" type="http://www.w3.org/ns/wsdl/http" ' +
            'whttp:methodDefault="POST">\n' +
            '    <operation ref="tns:placeSigned" whttp:location="signed"><input messageLabel="In">' +
            '<whttp:header name="X-Token" type="xs:string" required="true"/></input></operation>\n' +
            '  </binding>\n' +
            '  <service name="hsvc" interface="tns:pt"><endpoint name="hp" binding="tns:hb" ' +
            'address="https://example.test/h/"/></service>\n' +
            '  <service name="svc"'),
        { result } = await convertWsdl(content, { requestType }),
        bodies = getRequests(getCollection(result)).filter((request) => { return request.name === 'placeSigned'; })
          .map(getRequestBody);
      expect(bodies).to.have.lengthOf(2);
      expect(bodies.filter((body) => { return body.includes('soap:Header'); })).to.have.lengthOf(1);
      bodies.forEach((body) => { expect(body).to.not.include('X-Token'); });
    });
  });
});

describe('Issue 20 SOAPMessageHelper cache', function () {
  const xmlParser = new XMLParser(),
    body = createElement('Body'),
    policy = { B: [] };

  it('reuses the envelope of identical inputs', function () {
    const helper = new SOAPMessageHelper(),
      first = helper.convertInputToMessage(body, policy, 'soap', xmlParser, [createElement('Auth')]),
      second = helper.convertInputToMessage(body, policy, 'soap', xmlParser, [createElement('Auth')]);
    expect(second).to.equal(first);
    expect(Object.keys(helper.cache.cache)).to.have.lengthOf(1);
  });

  it('shares one entry among the inputs that write no header', function () {
    const helper = new SOAPMessageHelper(),
      envelopes = [[[], undefined], [undefined, []], ['', undefined], [undefined, undefined]].map(([info, headers]) => {
        return helper.convertInputToMessage(body, info, 'soap', xmlParser, headers);
      });
    expect(new Set(envelopes).size).to.equal(1);
    expect(envelopes[0]).to.not.include('soap:Header');
    expect(Object.keys(helper.cache.cache)).to.have.lengthOf(1);
  });

  it('keys the envelope on its header blocks, object-shaped policy, mustUnderstand and protocol', function () {
    const helper = new SOAPMessageHelper(),
      plain = helper.convertInputToMessage(body, undefined, 'soap', xmlParser),
      withHeader = helper.convertInputToMessage(body, undefined, 'soap', xmlParser, [createElement('Auth')]),
      withMustUnderstand = helper.convertInputToMessage(body, undefined, 'soap', xmlParser,
        [{ ...createElement('Auth'), mustUnderstand: true }]),
      withPolicy = helper.convertInputToMessage(body, policy, 'soap', xmlParser),
      soap12 = helper.convertInputToMessage(body, undefined, 'soap12', xmlParser),
      plainAgain = helper.convertInputToMessage(body, undefined, 'soap', xmlParser);
    expect(new Set([plain, withHeader, withMustUnderstand, withPolicy, soap12]).size).to.equal(5);
    expect(plain).to.not.include('Header');
    expect(withHeader).to.include('<tns:Auth xmlns:tns="urn:k">string</tns:Auth>');
    expect(withMustUnderstand).to.include('<tns:Auth xmlns:tns="urn:k" soap:mustUnderstand="1">string</tns:Auth>');
    expect(withPolicy).to.include('<wsse:Security soap:mustUnderstand="1"');
    expect(soap12).to.include('<soap12:Envelope');
    expect(plainAgain).to.equal(plain);
    expect(Object.keys(helper.cache.cache)).to.have.lengthOf(5);
  });
});
