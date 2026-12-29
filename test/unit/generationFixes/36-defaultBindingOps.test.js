const expect = require('chai').expect,
  path = require('path'),
  { WsdlInformationService11 } = require('../../../lib/WsdlInformationService11'),
  {
    CORPUS_DIR,
    convertFolder,
    convertWsdl,
    convertCorpus,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getBodyContent,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  INHERITANCE_SKIPPED = ['diamondSOAPBinding', 'diamondHTTPBinding'].map((binding) => {
    return {
      code: 'SERVICE_INITIATED_OPERATION_SKIPPED',
      message: 'Operation "announce" of interface "diamondInterface" has the pattern ' +
        'http://www.w3.org/ns/wsdl/out-only, which starts with a message from the service, so binding ' +
        `"${binding}" has no request for it.`,
      binding,
      interface: 'diamondInterface',
      operation: 'announce',
      pattern: 'http://www.w3.org/ns/wsdl/out-only'
    };
  }),
  WSDL11_HELLO_WORLD_NAMES = ['sayHi', 'greetMe', 'testNillable', 'greetMeLater', 'greetMeSometime', 'greetMeOneWay',
    'testDocLitFault', 'testDocLitBare'];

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
 * Returns the request names of each folder of a collection
 * @param {object} collection the v3 or v2.1 collection
 * @returns {object} folder name -> request names
 */
function getFolderNames(collection) {
  const folders = {};
  (collection.items || collection.item).forEach((folder) => {
    folders[folder.name] = getRequests(folder).map((request) => { return request.name; });
  });
  return folders;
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

describe('Issue 36: WSDL 2.0 interface operations bound by the default binding rules', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a binding without operations binds every interface operation', async function () {
        const { result, requests } = await convert(readRepro('i36.wsdl'), requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        // A binding without wsoap:version is SOAP 1.2 (issue 38).
        expect(getRequestBody(requests[0])).to.include('<soap12:Envelope ');
        expect(getBodyContent(getRequestBody(requests[0])))
          .to.equal('    <tns:greet xmlns:tns="urn:acme">string</tns:greet>');
        expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['greet response']);
        expect(getBodyContent(getExamples(requests[0])[0].body))
          .to.equal('    <tns:greeting xmlns:tns="urn:acme">string</tns:greeting>');
        expect(getAction(requests[0])).to.equal(undefined);
        if (requestType === 'SOAP') {
          expect(requests[0].$kind).to.equal('soap-request');
          expect(requests[0].url).to.equal('{{epBaseUrl}}/greet');
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('a reusable binding uses the interface of the service that applies it', async function () {
        const { result, requests } = await convert(readRepro('i36-reusableBinding.wsdl'), requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getBodyContent(getRequestBody(requests[0])))
          .to.equal('    <tns:greet xmlns:tns="urn:acme">string</tns:greet>');
        expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['greet response']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('a multi-file definition whose binding has no operations binds the imported interface', async function () {
        const { result } = await convertCorpus('wsdl20/imports', { requestType }),
          requests = getRequests(getCollection(result));
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getRequestBody(requests[0])).to.include('<t:greet xmlns:t="urn:acme:root">string</t:greet>');
        expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['greet response']);
        if (requestType === 'SOAP') {
          // iface:greeter resolves in urn:acme:iface, the namespace of the imported file that defines it.
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('a partial binding fills in the operations it does not list, the listed ones first', async function () {
        const { result } = await convertCorpus('wsdl20/inheritance.wsdl', { requestType }),
          collection = getCollection(result),
          folders = getFolderNames(collection),
          soapRequests = getRequests((collection.items || collection.item).find((folder) => {
            return folder.name === 'soapEndpoint';
          }));
        expect(folders).to.deep.equal({
          soapEndpoint: ['getItem', 'clear', 'raw', 'audit', 'ping'],
          // The mirror service's endpoint applies the same binding, so it gets a copy (issue 49).
          mirrorEndpoint: ['getItem', 'clear', 'raw', 'audit', 'ping'],
          // The HTTP binding lists none, so all follow interface order: own operations, then inherited breadth-first.
          httpEndpoint: ['clear', 'raw', 'audit', 'ping', 'getItem']
        });
        // The skipped operation is reported in result.warnings only, never in a description.
        expect(JSON.stringify(collection)).to.not.include('announce');
        expect(getAction(soapRequests[0])).to.equal('urn:acme:inventory:getItem');
        soapRequests.slice(1).forEach((request) => { expect(getAction(request), request.name).to.equal(undefined); });
        expect(getBodyContent(getRequestBody(soapRequests[3])))
          .to.equal('    <tns:audit xmlns:tns="urn:acme:inventory">string</tns:audit>');
        expect(getExamples(soapRequests[3])).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(getRequests(collection).filter((request) => { return request.$kind === 'http-request'; })
            .map((request) => { return request.name; })).to.deep.equal(folders.httpEndpoint);
          expect(result.warnings).to.deep.equal(INHERITANCE_SKIPPED);
        }
      });

      it('keeps the binding order of the operations it lists', async function () {
        const { requests } = await convert(readRepro('i20-header-cache20.wsdl'), requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['placeAnonymous', 'placeSigned']);
      });

      it('an out-only operation gets no request and is reported', async function () {
        const { result, requests } = await convert(readRepro('i36-outOnly.wsdl'), requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{
            code: 'SERVICE_INITIATED_OPERATION_SKIPPED',
            message: 'Operation "alert" of interface "greeter" has the pattern http://www.w3.org/ns/wsdl/out-only, ' +
              'which starts with a message from the service, so binding "greeterSoap" has no request for it.',
            binding: 'greeterSoap',
            interface: 'greeter',
            operation: 'alert',
            pattern: 'http://www.w3.org/ns/wsdl/out-only'
          }]);
        }
      });

      it('an explicitly bound out-only operation gets no request either', async function () {
        const content = readRepro('i36-outOnly.wsdl').replace('wsoap:protocol="http://www.w3.org/2003/05/soap/' +
            'bindings/HTTP/"/>', 'wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/">\n' +
            '    <operation ref="tns:alert"/><operation ref="tns:greet" wsoap:action="urn:acme:greet"/>\n' +
            '  </binding>'),
          { result, requests } = await convert(content, requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getAction(requests[0])).to.equal('urn:acme:greet');
        if (requestType === 'SOAP') {
          expect(result.warnings.map((warning) => { return warning.code; }))
            .to.deep.equal(['SERVICE_INITIATED_OPERATION_SKIPPED']);
        }
      });

      it('defaulted operations of a SOAP 1.2 binding get its version, faults and no listed header', async function () {
        const { result, requests } = await convert(readRepro('i36-mixed.wsdl'), requestType),
          [order, cancel, log] = requests;
        // log has no pattern, so it is in-out (WSDL 2.0 Part 1 section 2.4.3), and news (out-only) is skipped.
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['order', 'cancel', 'log']);
        expect(getAction(order)).to.equal('urn:shop:order');
        expect(getRequestBody(order)).to.include('<soap12:Header>\n' +
          '    <tns:auth xmlns:tns="urn:shop" soap12:mustUnderstand="1">string</tns:auth>\n' +
          '  </soap12:Header>');
        expect(getRequestBody(cancel)).to.equal('<?xml version="1.0" encoding="utf-8"?>\n' +
          '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">\n' +
          '  <soap12:Body>\n' +
          '    <tns:cancel xmlns:tns="urn:shop">string</tns:cancel>\n' +
          '  </soap12:Body>\n' +
          '</soap12:Envelope>\n');
        expect(getRequestBody(log)).to.not.include('Header');
        expect(getBodyContent(getRequestBody(log))).to.equal('    <tns:log xmlns:tns="urn:shop">string</tns:log>');
        expect(getExamples(cancel).map((example) => { return [example.name, example.statusCode]; }))
          .to.deep.equal([['cancel response', 200], ['cancel fault - outOfStock', 500]]);
        // v2.1 fault examples put the fault element directly in the Body (pre-existing).
        expect(getExamples(cancel)[1].body).to.include(requestType === 'SOAP' ?
          '<soap12:Detail>\n        <tns:outOfStock xmlns:tns="urn:shop">string</tns:outOfStock>' :
          '<soap12:Body>\n    <tns:outOfStock xmlns:tns="urn:shop">string</tns:outOfStock>');
        expect(getExamples(log)).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(requests.map((request) => { return request.settings.soapVersion; }))
            .to.deep.equal(['1.2', '1.2', '1.2']);
          expect(result.warnings.map((warning) => { return warning.operation; })).to.deep.equal(['news']);
        }
      });

      it('two bindings in one definition keep their own operations and envelopes', async function () {
        const content = readRepro('i36-mixed.wsdl').replace('</description>', `  <interface name="other">
    <operation name="cancel"><input messageLabel="In" element="tns:order"/></operation>
  </interface>
  <binding name="otherSoap" interface="tns:other" type="http://www.w3.org/ns/wsdl/soap" wsoap:version="1.1"
           wsoap:protocol="http://www.w3.org/2006/01/soap11/bindings/HTTP/"/>
  <service name="otherService" interface="tns:other">
    <endpoint name="otherEndpoint" binding="tns:otherSoap" address="https://example.test/other"/>
  </service>
</description>`),
          { result } = await convertWsdl(content, { requestType }),
          folders = getFolderNames(getCollection(result)),
          other = getRequests(getCollection(result)).filter((request) => {
            return JSON.stringify(request.url || request.request.url).includes('otherEndpoint');
          });
        expect(folders).to.deep.equal({ shopEndpoint: ['order', 'cancel', 'log'], otherEndpoint: ['cancel'] });
        expect(getRequestBody(other[0])).to.equal('<?xml version="1.0" encoding="utf-8"?>\n' +
          '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
          '  <soap:Body>\n' +
          '    <tns:order xmlns:tns="urn:shop">string</tns:order>\n' +
          '  </soap:Body>\n' +
          '</soap:Envelope>\n');
      });

      it('leaves WSDL 1.1 bindings as they were', async function () {
        const { result } = await convertCorpus('hello_world.wsdl', { requestType }),
          wcf = await convertFolder(readFolder(path.join(CORPUS_DIR, 'wcf'), 'tempuri.org.wsdl'), { requestType }),
          wcfNames = getRequests(getCollection(wcf.result)).map((request) => { return request.name; });
        expect(new WsdlInformationService11().getEffectiveBindingOperations).to.equal(undefined);
        // Every port gets a copy of its binding's requests (issue 49): 10 Greeter ports, 2 Doc_Lit_Bare ports (a third
        // one has the address of another).
        expect(getRequests(getCollection(result)).map((request) => { return request.name; }))
          .to.deep.equal([].concat(...new Array(10).fill(WSDL11_HELLO_WORLD_NAMES.slice(0, 7)),
            WSDL11_HELLO_WORLD_NAMES.slice(7), WSDL11_HELLO_WORLD_NAMES.slice(7)));
        // basicHttpEndpoint is added (issue 49) and the two net.tcp bindings are skipped (issue 51).
        expect(wcfNames).to.have.length(13 * 9);
        expect(wcfNames.slice(0, 13)).to.deep.equal(['EchoWithTimeout', 'MessageRequestReply', 'Echo', 'EchoComplex',
          'TestFault', 'ThrowInvalidOperationException', 'GetDataUsingDataContract', 'ValidateMessagePropertyHeaders',
          'UserGetAuthToken', 'UserGamePlayGetList', 'MessageContractRequestReply',
          'MessageContractRequestReplyNotWrapped', 'EchoHttpRequestMessageProperty']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
          expect(wcf.result.warnings.map((warning) => { return warning.code; }))
            .to.deep.equal(['NON_HTTP_TRANSPORT_SKIPPED', 'NON_HTTP_TRANSPORT_SKIPPED']);
        }
      });
    });
  });

  it('names a listed operation as before and a defaulted one after the interface operation', async function () {
    const content = readRepro('i36-outOnly.wsdl')
        .replace('xmlns:tns="urn:acme"', 'xmlns:tns="urn:acme" xmlns:a="urn:acme"')
        .replace('wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/"/>',
          'wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/"><operation ref="a:greet"/></binding>'),
      { result, requests } = await convert(content, 'SOAP'),
      defaulted = await convert(readRepro('i36-outOnly.wsdl'), 'SOAP');
    // A listed operation keeps the name it had, prefix included (W20-QNAME-PREFIX, next batch).
    expect(requests.map((request) => { return request.name; })).to.deep.equal(['a:greet']);
    expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['a:greet response']);
    expect(defaulted.requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
    expect(result.warnings.map((warning) => { return warning.code; }))
      .to.deep.equal(['SERVICE_INITIATED_OPERATION_SKIPPED']);
  });

  it('a reusable binding whose interface is unknown gives no requests and is reported', async function () {
    const unapplied = await convert(readRepro('i36-reusableUnapplied.wsdl'), 'SOAP'),
      noInterface = await convert(readRepro('i36-reusableNoInterface.wsdl'), 'SOAP'),
      http = await convert(readRepro('i36-reusableNoInterface.wsdl'), 'HTTP');
    // The other binding of the definition converts as usual.
    expect(unapplied.requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
    expect(getExamples(unapplied.requests[0]).map((example) => { return example.name; }))
      .to.deep.equal(['greet response']);
    expect(unapplied.result.warnings).to.deep.equal([{
      code: 'INTERFACE_NOT_FOUND',
      message: 'Binding "B" has no interface attribute and no endpoint applies it, so its interface is unknown and ' +
        'no requests were created for it.',
      binding: 'B'
    }]);
    expect(noInterface.requests).to.deep.equal([]);
    expect(http.requests).to.deep.equal([]);
    expect(noInterface.result.warnings).to.deep.equal([{
      code: 'INTERFACE_NOT_FOUND',
      message: 'Binding "B" has no interface attribute and service "s", whose endpoint applies it, has none either, ' +
        'so its interface is unknown and no requests were created for it.',
      binding: 'B',
      service: 's'
    }]);
  });

  it('an operation listed twice gets one request and is reported', async function () {
    const { result, requests } = await convert(readRepro('i36-duplicateOperation.wsdl'), 'SOAP');
    expect(requests.map((request) => { return [request.name, request.action]; }))
      .to.deep.equal([['other', 'urn:o1'], ['greet', undefined]]);
    expect(result.warnings).to.deep.equal([{
      code: 'DUPLICATE_BINDING_OPERATION',
      message: 'Binding "B" lists operation "tns:other" more than once. Only the first one gets a request.',
      binding: 'B',
      interface: 'I',
      operation: 'tns:other'
    }]);
  });

  it('an interface without operations gives no requests and is reported', async function () {
    const { result, requests } = await convert(readRepro('i36-emptyInterface.wsdl'), 'SOAP');
    expect(requests).to.deep.equal([]);
    expect(result.warnings).to.deep.equal([{
      code: 'INTERFACE_WITHOUT_OPERATIONS',
      message: 'Interface "I" has no operations, declared or inherited, so binding "B" has no requests.',
      binding: 'B',
      interface: 'I'
    }]);
  });

  it('#none, #any and #other messages get an empty Body, listed or defaulted', async function () {
    const soap = getRequests(getCollection((await convertCorpus('wsdl20/inheritance.wsdl')).result)),
      listed = readRepro('i36.wsdl').replace(/element="tns:greet(ing)?"/g, 'element="#none"')
        .replace('wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/"/>',
          'wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/"><operation ref="tns:greet"/></binding>'),
      // Both bindings have no wsoap:version, so they are SOAP 1.2 (issue 38).
      emptyEnvelope = '<?xml version="1.0" encoding="utf-8"?>\n' +
        '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">\n' +
        '  <soap12:Body/>\n' +
        '</soap12:Envelope>\n';
    ['clear', 'raw'].forEach((name) => {
      const request = soap.find((item) => { return item.name === name && item.$kind === 'soap-request'; });
      expect(getRequestBody(request), name).to.equal(emptyEnvelope);
      expect(getExamples(request).map((example) => { return example.body; }), name).to.deep.equal([emptyEnvelope]);
    });
    for (const requestType of MODES) {
      const { requests } = await convert(listed, requestType);
      expect(getRequestBody(requests[0]), requestType).to.equal(emptyEnvelope);
      expect(getExamples(requests[0])[0].body, requestType).to.equal(emptyEnvelope);
    }
  });

  it('validateTransaction matches a prefixed root without a SOAPAction only on its own endpoint', async function () {
    // Op (/one) and Other (/two) send the same tns:Foo with soapAction="".
    expect(await validateConversion([{ fileName: '/s.wsdl', content: readRepro('i36-twoBindings11.wsdl') }]))
      .to.deep.equal({
        endpoints: [
          { name: 'Op', endpoint: 'POST soap Op', mismatches: [], responses: [[]] },
          { name: 'Other', endpoint: 'POST soap Other', mismatches: [], responses: [[]] }
        ],
        missing: []
      });
  });

  it('validateTransaction matches the defaulted requests and finds no mismatch', async function () {
    const repro = (fileName) => { return [{ fileName: '/s.wsdl', content: readRepro(fileName) }]; },
      single = await validateConversion(repro('i36.wsdl')),
      reusable = await validateConversion(repro('i36-reusableBinding.wsdl')),
      mixed = await validateConversion(repro('i36-mixed.wsdl')),
      imports = await validateConversion(readFolder(path.join(CORPUS_DIR, 'wsdl20/imports'), 'root.wsdl')),
      inheritance = await validateConversion([{ fileName: '/s.wsdl',
        content: require('fs').readFileSync(path.join(CORPUS_DIR, 'wsdl20/inheritance.wsdl'), 'utf8') }]);
    // Every binding but mixed's lacks wsoap:version, so it is SOAP 1.2 (issue 38).
    [single, reusable, imports].forEach((validation) => {
      expect(validation).to.deep.equal({
        endpoints: [{ name: 'greet', endpoint: 'POST soap12 greet', mismatches: [], responses: [[]] }],
        missing: []
      });
    });
    expect(mixed).to.deep.equal({
      endpoints: [
        { name: 'order', endpoint: 'POST soap12 order', mismatches: [], responses: [[]] },
        { name: 'cancel', endpoint: 'POST soap12 cancel', mismatches: [], responses: [[], []] },
        { name: 'log', endpoint: 'POST soap12 log', mismatches: [], responses: [] }
      ],
      missing: []
    });
    // clear and raw both send an empty Body to one endpoint without a SOAPAction, so both match the first, as
    // issue 23 decided; HTTP-binding requests are not matched to their operations, as before.
    expect(inheritance.endpoints.slice(0, 5)).to.deep.equal([
      { name: 'getItem', endpoint: 'POST soap12 getItem', mismatches: [], responses: [[], []] },
      { name: 'clear', endpoint: 'POST soap12 clear', mismatches: [], responses: [[]] },
      { name: 'raw', endpoint: 'POST soap12 clear', mismatches: [], responses: [[]] },
      { name: 'audit', endpoint: 'POST soap12 audit', mismatches: [], responses: [] },
      { name: 'ping', endpoint: 'POST soap12 ping', mismatches: [], responses: [[]] }
    ]);
    expect(inheritance.missing).to.deep.equal([]);
  });
});
