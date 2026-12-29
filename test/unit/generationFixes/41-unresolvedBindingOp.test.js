const expect = require('chai').expect,
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  NO_SUCH_OPERATION_ENVELOPE = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body>\n' +
    '    <tns:noSuchOperation xmlns:tns="urn:acme">The element or type could not be found tns:noSuchOperation' +
    '</tns:noSuchOperation>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n',
  INTERFACE_OPERATION_NOT_FOUND = {
    code: 'INTERFACE_OPERATION_NOT_FOUND',
    message: 'Binding "greeterSoap" references operation "tns:noSuchOperation", but interface "greeter" has no such ' +
      'operation, declared or inherited. Interface operations: greet. The request has a placeholder body and no ' +
      'examples.',
    binding: 'greeterSoap',
    interface: 'greeter',
    operation: 'tns:noSuchOperation'
  };

/**
 * Converts a WSDL and returns its requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, collection, requests }
 */
async function convert(content, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    collection = getCollection(result);
  return { result, collection, requests: getRequests(collection) };
}

/**
 * Returns the SOAPAction of a request: the v3 action, or the v2.1 SOAPAction header
 * @param {object} request the request item
 * @returns {string} the action, undefined when there is none
 */
function getAction(request) {
  if (request.$kind) {
    return request.action;
  }
  const header = (request.request.header || []).find((entry) => { return entry.key === 'SOAPAction'; });
  return header ? header.value : undefined;
}

describe('Issue 41: a WSDL 2.0 binding operation whose ref does not resolve', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('keeps the request with a placeholder body and reports it', async function () {
        const { result, collection, requests } = await convert(readRepro('i41.wsdl'), requestType),
          [greet, noSuchOperation] = requests;
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet', 'noSuchOperation']);
        expect(getExamples(greet).map((example) => { return example.name; })).to.deep.equal(['greet response']);
        expect(getRequestBody(noSuchOperation)).to.equal(NO_SUCH_OPERATION_ENVELOPE);
        expect(getAction(noSuchOperation)).to.equal('urn:acme:nope');
        expect(getExamples(noSuchOperation)).to.deep.equal([]);
        expect(JSON.stringify(collection)).to.not.include('INTERFACE_OPERATION_NOT_FOUND');
        if (requestType === 'SOAP') {
          expect(noSuchOperation.url).to.equal('{{epBaseUrl}}/greet');
          expect(result.warnings).to.deep.equal([INTERFACE_OPERATION_NOT_FOUND]);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('the broken fixture keeps noSuchOperation and gets opC by the default binding rules', async function () {
        const { result } = await convertCorpus('wsdl20/broken.wsdl', { requestType }),
          requests = getRequests(getCollection(result)),
          [noSuchOperation, opC] = requests;
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['noSuchOperation', 'opC']);
        expect(getRequestBody(noSuchOperation)).to.include('<tns:noSuchOperation xmlns:tns="urn:acme:broken">The ' +
          'element or type could not be found tns:noSuchOperation</tns:noSuchOperation>');
        // The fixture declares no types, so opC's input element is a placeholder too.
        expect(getRequestBody(opC)).to.include('<tns:thing xmlns:tns="urn:acme:broken">The element or type could ' +
          'not be found tns:thing</tns:thing>');
        if (requestType === 'SOAP') {
          // The fixture's wsoap:version="2.0" is reported since issue 38.
          expect(result.warnings.map((warning) => { return warning.code; }))
            .to.deep.equal(['UNKNOWN_SOAP_VERSION', 'INTERFACE_NOT_FOUND', 'INTERFACE_OPERATION_NOT_FOUND']);
          expect(result.warnings[2]).to.deep.equal({
            code: 'INTERFACE_OPERATION_NOT_FOUND',
            message: 'Binding "brokenBinding" references operation "tns:noSuchOperation", but interface "c" has no ' +
              'such operation, declared or inherited. Interface operations: opC. The request has a placeholder ' +
              'body and no examples.',
            binding: 'brokenBinding',
            interface: 'c',
            operation: 'tns:noSuchOperation'
          });
        }
      });

      it('a ref to an operation of an unrelated interface does not resolve', async function () {
        const content = readRepro('i41.wsdl').replace('</interface>', `</interface>
  <interface name="unrelated">
    <operation name="noSuchOperation"><input messageLabel="In" element="tns:greeting"/></operation>
  </interface>`),
          { result, requests } = await convert(content, requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet', 'noSuchOperation']);
        expect(getRequestBody(requests[1])).to.equal(NO_SUCH_OPERATION_ENVELOPE);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([INTERFACE_OPERATION_NOT_FOUND]);
        }
      });

      it('a binding whose interface is not defined keeps its listed operations, reported once', async function () {
        const { result, requests } = await convert(readRepro('i41-missingInterface.wsdl'), requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getRequestBody(requests[0])).to.include('<tns:greet xmlns:tns="urn:acme">The element or type could ' +
          'not be found tns:greet</tns:greet>');
        expect(getAction(requests[0])).to.equal('urn:acme:greet');
        expect(getExamples(requests[0])).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{
            code: 'INTERFACE_NOT_FOUND',
            message: 'Binding "greeterSoap" references interface "tns:greeterX", which is not defined. Defined ' +
              'interfaces: greeter. Only the operations it lists get requests, each with a placeholder body and no ' +
              'examples.',
            binding: 'greeterSoap',
            interface: 'tns:greeterX'
          }]);
        }
      });
    });
  });

  it('a ref whose prefix names another namespace resolves by local name and is reported', async function () {
    const content = readRepro('i41.wsdl').replace('xmlns:tns="urn:acme"', 'xmlns:tns="urn:acme" xmlns:x="urn:x"')
        .replace('<operation ref="tns:greet"', '<operation ref="x:greet"')
        .replace('<operation ref="tns:noSuchOperation" wsoap:action="urn:acme:nope"/>', ''),
      { result, requests } = await convert(content, 'SOAP');
    // The request keeps its name as before, prefix included (W20-QNAME-PREFIX, next batch).
    expect(requests.map((request) => { return request.name; })).to.deep.equal(['x:greet']);
    expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['x:greet response']);
    expect(result.warnings).to.deep.equal([{
      code: 'QNAME_NAMESPACE_MISMATCH',
      message: 'Binding "greeterSoap" references operation "x:greet" in namespace "urn:x", but greet is only defined ' +
        'in "urn:acme". It was used anyway.',
      binding: 'greeterSoap',
      interface: 'greeter',
      operation: 'x:greet'
    }]);
  });

  it('words the warning after what the request of an HTTP binding holds', async function () {
    const { result, requests } = await convert(readRepro('i41-http.wsdl'), 'SOAP'),
      [getNope, , postNope] = requests;
    expect(requests.map((request) => { return request.name; })).to.deep.equal(['nope', 'ok', 'nope', 'ok']);
    expect(getRequestBody(getNope)).to.equal(undefined);
    expect(getRequestBody(postNope)).to.include('<tns:nope xmlns:tns="urn:acme">The element or type could not be ' +
      'found tns:nope</tns:nope>');
    expect(result.warnings.map((warning) => { return [warning.binding, warning.message]; })).to.deep.equal([
      ['H', 'Binding "H" references operation "tns:nope", but interface "I" has no such operation, declared or ' +
        'inherited. Interface operations: ok. The request has no body and no examples.'],
      ['P', 'Binding "P" references operation "tns:nope", but interface "I" has no such operation, declared or ' +
        'inherited. Interface operations: ok. The request has a placeholder body and no examples.']
    ]);
  });

  it('validateTransaction matches both requests and does not throw', async function () {
    // HEAD's empty Body mismatched; the placeholder matches the input the operation now has.
    expect(await validateConversion([{ fileName: '/s.wsdl', content: readRepro('i41.wsdl') }])).to.deep.equal({
      endpoints: [
        { name: 'greet', endpoint: 'POST soap greet', mismatches: [], responses: [[]] },
        { name: 'noSuchOperation', endpoint: 'POST soap noSuchOperation', mismatches: [], responses: [] }
      ],
      missing: []
    });
  });
});
