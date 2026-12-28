const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { WSDLParserFactory } = require('../../../lib/WSDLParserFactory'),
  { getEnvelopeBodyElement, getBodyLayout } = require('../../../lib/utils/soapBindingMessage'),
  { EMPTY_ELEMENT_BY_DEFAULT } = require('../../../lib/constants/processConstants'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    isNamespaceWellFormed
  } = require('./helpers'),
  fs = require('fs'),
  path = require('path'),
  // Workday-style: an input with a part and a soap:header, an output message without parts.
  WORKDAY = fs.readFileSync(path.join(__dirname, '../../data/validWSDLs11/emptyMessagesIssue.wsdl'), 'utf8'),
  MODES = ['SOAP', 'HTTP'],
  SOAP11 = 'http://schemas.xmlsoap.org/soap/envelope/',
  SOAP12 = 'http://www.w3.org/2003/05/soap-envelope',
  ENCODED = 'soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
    'xmlns:soapenc="http://schemas.xmlsoap.org/soap/encoding/"',
  // The spec's expected PingRpc request, as written.
  PING_RPC_REQUEST = '<?xml version="1.0" encoding="utf-8"?>\n' +
    `<soap:Envelope xmlns:soap="${SOAP11}">\n` +
    '  <soap:Body>\n' +
    '    <rpc:PingRpc xmlns:rpc="urn:ping"/>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n',
  EMPTY_BODY = `<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body/></soap:Envelope>`,
  SOAP_REPROS = ['i23.wsdl', 'i23-soap12.wsdl', 'i23-swapped.wsdl', 'i23-rpcEncoded.wsdl', 'i23-headers.wsdl',
    'i23-wsSecurity.wsdl', 'i23-oneWay.wsdl'],
  SECURITY_HEADER = '<soap:Header><wsse:Security soap:mustUnderstand="1" ' +
    'xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd"/></soap:Header>',
  // A UsernameToken policy, which SOAP mode turns into the request auth.
  USERNAME_TOKEN = readRepro('i23-wsSecurity.wsdl').replace(/<sp:TransportBinding>[\s\S]*<\/sp:TransportBinding>/,
    '<sp:SupportingTokens><wsp:Policy><sp:UsernameToken sp:IncludeToken="http://docs.oasis-open.org/ws-sx/' +
    'ws-securitypolicy/200702/IncludeToken/AlwaysToRecipient"/></wsp:Policy></sp:SupportingTokens>'),
  // Kept out of repros/: the form body is not an envelope, which the corpus-wide body checks expect.
  URLENCODED_HTTP = readRepro('i23-http.wsdl').replace('<mime:content type="text/xml"/>',
    '<mime:content type="application/x-www-form-urlencoded"/>'),
  // Kept out of repros/: #none and a missing element still give an <error> placeholder (issue 43, next batch).
  WSDL20 = `<?xml version="1.0" encoding="UTF-8"?>
<description xmlns="http://www.w3.org/ns/wsdl" xmlns:wsoap="http://www.w3.org/ns/wsdl/soap"
    xmlns:tns="urn:ping" xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:ping">
  <types>
    <xs:schema targetNamespace="urn:ping" elementFormDefault="qualified">
      <xs:element name="Pong"><xs:complexType><xs:sequence><xs:element name="note" type="xs:string"/></xs:sequence>
      </xs:complexType></xs:element>
    </xs:schema>
  </types>
  <interface name="PingInterface">
    <operation name="PingNone" pattern="http://www.w3.org/ns/wsdl/in-out">
      <input messageLabel="In" element="#none"/>
      <output messageLabel="Out" element="tns:Pong"/>
    </operation>
    <operation name="PingNoElement" pattern="http://www.w3.org/ns/wsdl/in-out">
      <input messageLabel="In"/>
      <output messageLabel="Out" element="#none"/>
    </operation>
  </interface>
  <binding name="PingSoapBinding" interface="tns:PingInterface" type="http://www.w3.org/ns/wsdl/soap"
      wsoap:protocol="http://www.w3.org/2003/05/soap/bindings/HTTP/">
    <operation ref="tns:PingNone" wsoap:action="urn:ping#PingNone"/>
    <operation ref="tns:PingNoElement" wsoap:action="urn:ping#PingNoElement"/>
  </binding>
  <service name="PingService" interface="tns:PingInterface">
    <endpoint name="PingEndpoint" binding="tns:PingSoapBinding" address="http://localhost/ping"/>
  </service>
</description>`;

/**
 * Removes the XML declaration and the indentation of a generated envelope
 * @param {string} envelope the envelope text
 * @returns {string} the envelope on one line
 */
function flatten(envelope) {
  return String(envelope).replace(/^<\?xml[^>]*\?>\s*/, '').replace(/>\s+</g, '><').trim();
}

/**
 * Converts a WSDL and returns its only request with a name, its envelope and its examples
 * @param {string} content the WSDL text
 * @param {string} name the request name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { request, body, examples, result }
 */
async function getOperation(content, name, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    requests = getRequests(getCollection(result)).filter((item) => { return item.name === name; });
  expect(requests, name).to.have.length(1);
  return { result, request: requests[0], body: getRequestBody(requests[0]), examples: getExamples(requests[0]) };
}

/**
 * Returns the operations the parser reads from a WSDL
 * @param {string} content the WSDL text
 * @returns {Promise<Array>} the operations
 */
async function getParsedOperations(content) {
  const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
    { requestType: 'SOAP' });
  await new Promise((resolve) => { schemaPack.mergeAndValidate(resolve); });
  return new WSDLParserFactory().getParser(schemaPack.input.data).getWsdlObject(schemaPack.parsedXML)
    .operationsArray;
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests, with their examples, against it
 * @param {string} content the WSDL text
 * @param {Function} edit changes a request before validation
 * @returns {Promise<object>} { items, result }: the requests and the validation result
 */
function validateGenerated(content, edit) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
      { requestType: 'HTTP', detailedBlobValidation: true });
    schemaPack.mergeAndValidate((mergeError) => {
      if (mergeError) {
        return reject(mergeError);
      }
      schemaPack.convert((convertError, conversion) => {
        if (convertError) {
          return reject(convertError);
        }
        const items = getRequests(getCollection(conversion));
        schemaPack.validateTransaction(edit ? items.map(edit) : items, (error, result) => {
          return error ? reject(error) : resolve({ items, result });
        });
      });
    });
  });
}

/**
 * Validates, in place of a generated request or of its first response example, an edited copy, in detailed mode
 * @param {string} content the WSDL text
 * @param {string} name the operation name
 * @param {string} side request or response
 * @param {RegExp|string} from what to replace in the generated envelope
 * @param {string} to the replacement
 * @returns {Promise<object>} { endpoints, reasons }: the endpoints the request matched and the reasons of the
 *  mismatches of that side
 */
async function validateEdited(content, name, side, from, to) {
  const edit = (item) => {
      if (item.name !== name) {
        return item;
      }
      return side === 'request' ?
        { ...item, response: [], request: { ...item.request, body: { ...item.request.body,
          raw: item.request.body.raw.replace(from, to) } } } :
        { ...item, response: [{ ...item.response[0], body: item.response[0].body.replace(from, to) }] };
    },
    { items, result } = await validateGenerated(content, edit),
    endpoints = result.requests[items.find((item) => { return item.name === name; }).id].endpoints,
    mismatches = endpoints.length === 0 ? [] : side === 'request' ? endpoints[0].mismatches :
      Object.values(endpoints[0].responses)[0].mismatches;
  return { endpoints, reasons: mismatches.map((mismatch) => { return mismatch.reason; }) };
}

describe('Issue 23: a message with no parts gets a SOAP envelope', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('document-style empty input yields empty Body (i23 PingDoc)', async function () {
        const { body, examples } = await getOperation(readRepro('i23.wsdl'), 'PingDoc', requestType);
        expect(body).to.contain('<soap:Body/>');
        expect(examples).to.have.length(1);
        expect(examples[0].body).to.contain('<soap:Body/>');
        expect(flatten(body)).to.equal(EMPTY_BODY);
        expect(flatten(examples[0].body)).to.equal(EMPTY_BODY);
      });

      it('rpc-style empty input yields empty wrapper (i23 PingRpc)', async function () {
        const { body, examples } = await getOperation(readRepro('i23.wsdl'), 'PingRpc', requestType);
        expect(body).to.match(/<(\w+):PingRpc xmlns:\1="urn:ping"\/>/);
        expect(body).to.equal(PING_RPC_REQUEST);
        expect(examples).to.have.length(1);
        expect(examples[0].body).to.match(/<(\w+):PingRpcResponse xmlns:\1="urn:ping"\/>/);
        expect(flatten(examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          '<rpc:PingRpcResponse xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
      });

      it('echoVoid has a body (axis1-interop-rpc-encoded), with the encoded wrapper labels', async function () {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          echoVoid = getRequests(getCollection(result)).find((item) => { return item.name === 'echoVoid'; }),
          body = getRequestBody(echoVoid),
          examples = getExamples(echoVoid);
        expect(body).to.not.equal(undefined);
        expect(body).to.contain('echoVoid xmlns:');
        // The spec's <rpc:echoVoid xmlns:rpc="http://soapinterop.org/"/> predates the #13/#21 encoded labels.
        expect(flatten(body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          `<rpc:echoVoid xmlns:rpc="http://soapinterop.org/" ${ENCODED}/></soap:Body></soap:Envelope>`);
        expect(examples).to.have.length(1);
        expect(flatten(examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          `<rpc:echoVoidResponse xmlns:rpc="http://soapinterop.org/" ${ENCODED}/></soap:Body></soap:Envelope>`);
      });

      it('SOAP 1.2: an empty soap12:Body and an empty rpc wrapper (i23-soap12)', async function () {
        const content = readRepro('i23-soap12.wsdl'),
          doc = await getOperation(content, 'PingDoc', requestType),
          rpc = await getOperation(content, 'PingRpc', requestType),
          emptyBody = `<soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Body/></soap12:Envelope>`;
        expect(flatten(doc.body)).to.equal(emptyBody);
        expect(flatten(doc.examples[0].body)).to.equal(emptyBody);
        expect(flatten(rpc.body)).to.equal(`<soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Body>` +
          '<rpc:PingRpc xmlns:rpc="urn:ping"/></soap12:Body></soap12:Envelope>');
        expect(flatten(rpc.examples[0].body)).to.equal(`<soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Body>` +
          '<rpc:PingRpcResponse xmlns:rpc="urn:ping"/></soap12:Body></soap12:Envelope>');
      });

      it('rpc/encoded: an empty wrapper with the encoded labels; document/encoded an empty Body', async function () {
        const content = readRepro('i23-rpcEncoded.wsdl'),
          rpc = await getOperation(content, 'PingEncoded', requestType),
          doc = await getOperation(content, 'PingDocEncoded', requestType);
        expect(flatten(rpc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          `<rpc:PingEncoded xmlns:rpc="urn:ping" ${ENCODED}/></soap:Body></soap:Envelope>`);
        expect(flatten(rpc.examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          `<rpc:PingEncodedResponse xmlns:rpc="urn:ping" ${ENCODED}/></soap:Body></soap:Envelope>`);
        expect(flatten(doc.body)).to.equal(EMPTY_BODY);
        expect(flatten(doc.examples[0].body)).to.equal(EMPTY_BODY);
      });

      it('soap:header blocks stay in the Header, input and output, next to an empty Body (i23-headers)',
        async function () {
          const content = readRepro('i23-headers.wsdl'),
            doc = await getOperation(content, 'PingDoc', requestType),
            rpc = await getOperation(content, 'PingRpc', requestType),
            plain = await getOperation(content, 'PingPlain', requestType),
            auth = '<soap:Header><tns:Auth xmlns:tns="urn:ping"><tns:token>string</tns:token></tns:Auth></soap:Header>',
            trace = '<soap:Header><tns:Trace xmlns:tns="urn:ping"><tns:traceId>string</tns:traceId></tns:Trace>' +
              '</soap:Header>';
          expect(flatten(doc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${auth}<soap:Body/>` +
            '</soap:Envelope>');
          expect(flatten(doc.examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${trace}<soap:Body/>` +
            '</soap:Envelope>');
          expect(flatten(rpc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${auth}<soap:Body>` +
            '<rpc:PingRpc xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
          expect(flatten(rpc.examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${trace}<soap:Body>` +
            '<rpc:PingRpcResponse xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
          // Same empty message without headers: the envelope cache must not hand it another operation's Header.
          expect(flatten(plain.body)).to.equal(EMPTY_BODY);
          expect(flatten(plain.examples[0].body)).to.equal(EMPTY_BODY);
        });

      it('a one-way operation with an empty input gets an envelope and still no response example (i23-oneWay)',
        async function () {
          const content = readRepro('i23-oneWay.wsdl'),
            doc = await getOperation(content, 'NotifyDoc', requestType),
            rpc = await getOperation(content, 'NotifyRpc', requestType);
          expect(flatten(doc.body)).to.equal(EMPTY_BODY);
          expect(doc.examples).to.deep.equal([]);
          expect(flatten(rpc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
            '<rpc:NotifyRpc xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
          expect(rpc.examples).to.deep.equal([]);
        });

      it('an empty message on an HTTP binding still has no envelope (i23-http, also with a form body)',
        async function () {
          for (const content of [readRepro('i23-http.wsdl'), URLENCODED_HTTP]) {
            const { result } = await convertWsdl(content, { requestType }),
              requests = getRequests(getCollection(result));
            expect(requests).to.have.length(4);
            requests.forEach((request) => {
              const body = getRequestBody(request);
              expect(body === undefined || body === '' || Array.isArray(body) && body.length === 0, request.name)
                .to.equal(true);
              getExamples(request).forEach((example) => {
                expect(example.body === undefined || example.body === '', request.name).to.equal(true);
              });
            });
          }
        });

      it('a WS-Security policy header stays in the Header next to an empty Body (i23-wsSecurity)', async function () {
        const content = readRepro('i23-wsSecurity.wsdl'),
          doc = await getOperation(content, 'PingDoc', requestType),
          rpc = await getOperation(content, 'PingRpc', requestType);
        expect(flatten(doc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${SECURITY_HEADER}<soap:Body/>` +
          '</soap:Envelope>');
        expect(flatten(rpc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}">${SECURITY_HEADER}<soap:Body>` +
          '<rpc:PingRpc xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
        // Responses never carry the policy header, as for operations with parts.
        expect(flatten(doc.examples[0].body)).to.equal(EMPTY_BODY);
      });

      it('an output message without parts gets an empty Body (validWSDLs11 emptyMessagesIssue)', async function () {
        const { body, examples } = await getOperation(WORKDAY, 'Dissolve_Organization_Structure', requestType);
        expect(body).to.contain('<Organization_Structure_Dissolve xmlns="some/url">');
        expect(examples).to.have.length(1);
        expect(flatten(examples[0].body)).to.equal(EMPTY_BODY);
      });

      it('two operations sharing one empty message each get their own envelope, whatever their order',
        async function () {
          const inOrder = readRepro('i23.wsdl'),
            swapped = readRepro('i23-swapped.wsdl'),
            envelopes = async (content, name) => {
              const { body, examples } = await getOperation(content, name, requestType);
              return [flatten(body), flatten(examples[0].body)];
            },
            rpc = [PING_RPC_REQUEST, `<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
              '<rpc:PingRpcResponse xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>'].map(flatten);
          expect(await envelopes(inOrder, 'PingRpc')).to.deep.equal(rpc);
          expect(await envelopes(swapped, 'PingRpc')).to.deep.equal(rpc);
          expect(await envelopes(inOrder, 'PingDoc')).to.deep.equal([EMPTY_BODY, EMPTY_BODY]);
          expect(await envelopes(swapped, 'PingDoc')).to.deep.equal([EMPTY_BODY, EMPTY_BODY]);
          // Same message, another soap:body namespace, and no namespace for the output.
          expect(await envelopes(swapped, 'PingRpcOther')).to.deep.equal([
            `<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body><rpc:PingRpcOther xmlns:rpc="urn:ping:other"/>` +
            '</soap:Body></soap:Envelope>',
            `<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body><PingRpcOtherResponse/></soap:Body></soap:Envelope>`]);
        });

      it('writes namespace well-formed envelopes for every empty message repro', async function () {
        for (const repro of SOAP_REPROS) {
          const { result } = await convertWsdl(readRepro(repro), { requestType });
          getRequests(getCollection(result)).forEach((request) => {
            [getRequestBody(request), ...getExamples(request).map((example) => { return example.body; })]
              .forEach((envelope) => {
                expect(isNamespaceWellFormed(envelope), `${repro} ${request.name}`).to.equal(true);
              });
          });
        }
      });
    });
  });

  describe('SOAP mode only', function () {
    it('the request has a body field and its examples mirror it (i23)', async function () {
      for (const name of ['PingRpc', 'PingDoc']) {
        const { request, examples } = await getOperation(readRepro('i23.wsdl'), name, 'SOAP');
        expect(request.body, name).to.deep.equal({ content: getRequestBody(request) });
        expect(examples[0].raw.request.body, name).to.deep.equal(request.body);
        expect(examples[0].raw.response.body, name).to.deep.equal({ content: examples[0].body });
        expect(request.settings, name).to.deep.equal({ soapVersion: '1.1' });
      }
    });

    it('SOAP 1.2 operations keep soapVersion 1.2 (i23-soap12)', async function () {
      const { request } = await getOperation(readRepro('i23-soap12.wsdl'), 'PingDoc', 'SOAP');
      expect(request.settings).to.deep.equal({ soapVersion: '1.2' });
    });

    it('a UsernameToken policy becomes the request auth and the Body stays empty', async function () {
      const content = USERNAME_TOKEN,
        doc = await getOperation(content, 'PingDoc', 'SOAP'),
        rpc = await getOperation(content, 'PingRpc', 'SOAP');
      expect(doc.request.auth.type).to.equal('ws-security');
      expect(flatten(doc.body)).to.equal(EMPTY_BODY);
      expect(rpc.request.auth.type).to.equal('ws-security');
      expect(flatten(rpc.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
        '<rpc:PingRpc xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>');
    });

    it('reports no warning for an empty message', async function () {
      for (const repro of [...SOAP_REPROS, 'i23-http.wsdl']) {
        const { result } = await convertWsdl(readRepro(repro));
        expect(result.warnings, repro).to.deep.equal([]);
      }
      for (const content of [USERNAME_TOKEN, URLENCODED_HTTP]) {
        const { result } = await convertWsdl(content);
        expect(result.warnings).to.deep.equal([]);
      }
    });
  });

  describe('HTTP mode only', function () {
    it('a UsernameToken policy header stays in the Header with an empty Body', async function () {
      const content = USERNAME_TOKEN,
        doc = await getOperation(content, 'PingDoc', 'HTTP'),
        rpc = await getOperation(content, 'PingRpc', 'HTTP');
      expect(doc.request.request.body.mode).to.equal('raw');
      expect(flatten(doc.body)).to.match(new RegExp(`^<soap:Envelope xmlns:soap="${SOAP11}"><soap:Header>` +
        '<wsse:Security soap:mustUnderstand="1" [^>]*><wsse:UsernameToken>[\\s\\S]*</wsse:Security></soap:Header>' +
        '<soap:Body/></soap:Envelope>$'));
      expect(flatten(rpc.body)).to.match(new RegExp('<wsse:Security [\\s\\S]*</soap:Header><soap:Body>' +
        '<rpc:PingRpc xmlns:rpc="urn:ping"/></soap:Body></soap:Envelope>$'));
      expect(flatten(doc.examples[0].body)).to.equal(EMPTY_BODY);
    });
  });

  it('shapes the empty message in the shared envelope code: SOAP bindings only', async function () {
    const soap = await getParsedOperations(readRepro('i23.wsdl')),
      http = await getParsedOperations(readRepro('i23-http.wsdl')),
      pingRpc = soap.find((operation) => { return operation.name === 'PingRpc'; }),
      pingDoc = soap.find((operation) => { return operation.name === 'PingDoc'; });
    // The parsed message stays message-shaped; only the envelope is built from the wrapper or the empty fragment.
    expect(pingRpc.input[0].type).to.equal(EMPTY_ELEMENT_BY_DEFAULT);
    expect(getEnvelopeBodyElement(pingRpc, true)).to.include({ name: 'rpc:PingRpc', namespace: 'urn:ping',
      isRpcWrapper: true });
    expect(getEnvelopeBodyElement(pingRpc, true).children).to.deep.equal([]);
    expect(getEnvelopeBodyElement(pingRpc, false)).to.include({ name: 'rpc:PingRpcResponse', namespace: 'urn:ping' });
    expect(getEnvelopeBodyElement(pingDoc, true)).to.deep.equal({ name: '', type: 'BODY_FRAGMENT', children: [] });
    expect(getBodyLayout(pingDoc, true)).to.deep.equal([]);
    expect(getBodyLayout(pingRpc, true)).to.equal(undefined);
    expect(http).to.not.be.empty;
    http.forEach((operation) => {
      expect(getEnvelopeBodyElement(operation, true), operation.name).to.equal(operation.input[0]);
      expect(getEnvelopeBodyElement(operation, true).type, operation.name).to.equal(EMPTY_ELEMENT_BY_DEFAULT);
      expect(getBodyLayout(operation, true), operation.name).to.equal(undefined);
    });
  });

  it('does not read a message with parts the parser misses as empty', async function () {
    // A part in the WSDL namespace under another prefix, which the parser does not resolve (pre-existing).
    const content = readRepro('i23.wsdl')
      .replace('xmlns:tns="urn:ping"', 'xmlns:tns="urn:ping" xmlns:xsd="http://www.w3.org/2001/XMLSchema"')
      .replace('<wsdl:message name="PingIn"/>', '<wsdl:message name="PingIn">' +
        '<part xmlns="http://schemas.xmlsoap.org/wsdl/" name="x" type="xsd:string"/></wsdl:message>');
    for (const requestType of MODES) {
      for (const name of ['PingRpc', 'PingDoc']) {
        const { body, examples } = await getOperation(content, name, requestType);
        expect(body || '', `${requestType} ${name}`).to.not.contain('Envelope');
        expect(examples[0].body, `${requestType} ${name}`).to.contain(name === 'PingRpc' ?
          '<rpc:PingRpcResponse xmlns:rpc="urn:ping"/>' : '<soap:Body/>');
      }
    }
  });

  it('WSDL 2.0 #none and a missing element are left to issue 43: their envelopes are unchanged', async function () {
    const content = WSDL20,
      none = await getOperation(content, 'PingNone', 'SOAP'),
      noElement = await getOperation(content, 'PingNoElement', 'SOAP');
    // Not a WSDL 1.1 message without parts: the parser gives an error element, which issue 23 does not reshape.
    expect(flatten(none.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
      '<error>The element or type could not be found #none</error></soap:Body></soap:Envelope>');
    expect(flatten(none.examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
      '<tns:Pong xmlns:tns="urn:ping"><tns:note>string</tns:note></tns:Pong></soap:Body></soap:Envelope>');
    expect(flatten(noElement.examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
      '<error>The element or type could not be found #none</error></soap:Body></soap:Envelope>');
  });
});

describe('Issue 23: an empty request Body without a SOAPAction is matched by its endpoint', function () {
  const NO_ACTION = readRepro('i23-noAction.wsdl'),
    // NoActionB before NoActionA, in the portType and in the binding.
    OPERATION_PAIR = new RegExp('(<wsdl:operation name="NoActionA">[\\s\\S]*?</wsdl:operation>)(\\s*)' +
      '(<wsdl:operation name="NoActionB">[\\s\\S]*?</wsdl:operation>)', 'g'),
    SWAPPED = NO_ACTION.replace(OPERATION_PAIR, '$3$2$1'),
    // An operation with a Body part and no SOAPAction before them.
    PARTS_FIRST = NO_ACTION.replace('soapAction="urn:ping#DataOp"', 'soapAction=""'),
    getEndpoints = async (content, edit) => {
      const { items, result } = await validateGenerated(content, edit);
      return { result, byName: items.reduce((all, item) => {
        return { ...all, [item.name]: result.requests[item.id].endpoints };
      }, {}) };
    };

  it('matches soapAction="" and an absent soapAction to the first such operation of the endpoint', async function () {
    const { result, byName } = await getEndpoints(NO_ACTION);
    expect(byName.NoActionA.map((endpoint) => { return endpoint.endpoint; })).to.deep.equal(['POST soap NoActionA']);
    // Nothing in the request tells NoActionB from NoActionA, which comes first in document order.
    expect(byName.NoActionB.map((endpoint) => { return endpoint.endpoint; })).to.deep.equal(['POST soap NoActionA']);
    expect(byName.Other.map((endpoint) => { return endpoint.endpoint; })).to.deep.equal(['POST soap Other']);
    Object.values(byName).forEach((endpoints) => {
      expect(endpoints).to.have.length(1);
      expect(endpoints[0].mismatches).to.deep.equal([]);
      Object.values(endpoints[0].responses).forEach((response) => { expect(response.mismatches).to.deep.equal([]); });
    });
    expect(result.missingEndpoints).to.deep.equal([]);
  });

  it('follows document order, and skips an operation whose Body holds a part', async function () {
    const swapped = await getEndpoints(SWAPPED),
      partsFirst = await getEndpoints(PARTS_FIRST);
    expect(swapped.byName.NoActionA.map((endpoint) => { return endpoint.endpoint; }))
      .to.deep.equal(['POST soap NoActionB']);
    expect(swapped.byName.NoActionB.map((endpoint) => { return endpoint.endpoint; }))
      .to.deep.equal(['POST soap NoActionB']);
    expect(partsFirst.byName.NoActionA.map((endpoint) => { return endpoint.endpoint; }))
      .to.deep.equal(['POST soap NoActionA']);
    expect(partsFirst.byName.NoActionA[0].mismatches).to.deep.equal([]);
  });

  it('compares the endpoint path exactly: an empty Body at /data is not Other at /data/other', async function () {
    // Review probe c7: the only operation with an empty Body lives under a longer path of the same host.
    const nested = NO_ACTION.replace('location="http://localhost/other"', 'location="http://localhost/data/other"'),
      { byName } = await getEndpoints(nested, (item) => {
        return item.name !== 'DataOnly' ? item : { ...item, response: [], request: { ...item.request,
          header: item.request.header.filter((header) => { return header.key !== 'SOAPAction'; }),
          body: { ...item.request.body, raw: item.request.body.raw.replace(/<soap:Body>[\s\S]*<\/soap:Body>/,
            '<soap:Body/>') } } };
      });
    expect(byName.DataOnly).to.deep.equal([]);
    expect(byName.Other.map((endpoint) => { return endpoint.endpoint; })).to.deep.equal(['POST soap Other']);
    expect(byName.Other[0].mismatches).to.deep.equal([]);
    expect(byName.NoActionA.map((endpoint) => { return endpoint.endpoint; })).to.deep.equal(['POST soap NoActionA']);
  });

  it('matches no operation where the endpoint has no empty Body, or the SOAPAction names none', async function () {
    const { byName } = await getEndpoints(NO_ACTION, (item) => {
      if (item.name === 'DataOnly') {
        return { ...item, response: [], request: { ...item.request,
          header: item.request.header.filter((header) => { return header.key !== 'SOAPAction'; }),
          body: { ...item.request.body, raw: item.request.body.raw.replace(/<soap:Body>[\s\S]*<\/soap:Body>/,
            '<soap:Body/>') } } };
      }
      if (item.name === 'NoActionA') {
        return { ...item, response: [], request: { ...item.request,
          header: [...item.request.header, { key: 'SOAPAction', value: 'urn:ping#Nosuch' }] } };
      }
      return item;
    });
    expect(byName.DataOnly).to.deep.equal([]);
    expect(byName.NoActionA).to.deep.equal([]);
  });
});

describe('Issue 23: generated empty-message bodies validate against their WSDL', function () {
  [...SOAP_REPROS].forEach((repro) => {
    it(`matches every generated request of ${repro} to its operation, without a mismatch`, async function () {
      const { items, result } = await validateGenerated(readRepro(repro));
      expect(items).to.not.be.empty;
      expect(result.missingEndpoints, repro).to.deep.equal([]);
      items.forEach((item) => {
        const endpoints = result.requests[item.id].endpoints;
        expect(endpoints, item.name).to.have.length(1);
        expect(endpoints[0].endpoint, item.name).to.match(new RegExp(` ${item.name}$`));
        expect(endpoints[0].mismatches, item.name).to.deep.equal([]);
        Object.values(endpoints[0].responses).forEach((response) => {
          expect(response.mismatches, item.name).to.deep.equal([]);
        });
      });
    });
  });

  it('matches the Workday request with an empty response to its operation, without a mismatch', async function () {
    const { items, result } = await validateGenerated(WORKDAY),
      endpoints = result.requests[items[0].id].endpoints;
    expect(items).to.have.length(1);
    expect(endpoints).to.have.length(1);
    expect(endpoints[0].mismatches).to.deep.equal([]);
    expect(Object.values(endpoints[0].responses).map((response) => { return response.mismatches; }))
      .to.deep.equal([[]]);
  });

  it('rejects a part in the Body of an empty document message, request and response', async function () {
    const content = readRepro('i23.wsdl'),
      element = '<soap:Body><tns:Ping xmlns:tns="urn:ping"/></soap:Body>',
      request = await validateEdited(content, 'PingDoc', 'request', '<soap:Body/>', element),
      response = await validateEdited(content, 'PingDoc', 'response', '<soap:Body/>', element);
    expect(request.endpoints[0].endpoint).to.equal('POST soap PingDoc');
    expect(request.reasons).to.deep.equal(['The Body must be empty, not hold Ping ("urn:ping")']);
    expect(response.reasons).to.deep.equal(['The response body is not a message of the operation']);
  });

  it('rejects an accessor in the wrapper of an empty rpc message, and a Body without the wrapper',
    async function () {
      const content = readRepro('i23.wsdl'),
        accessor = await validateEdited(content, 'PingRpc', 'request', '<rpc:PingRpc xmlns:rpc="urn:ping"/>',
          '<rpc:PingRpc xmlns:rpc="urn:ping"><a>1</a></rpc:PingRpc>'),
        renamed = await validateEdited(content, 'PingRpc', 'request', /PingRpc xmlns/, 'Other xmlns'),
        namespace = await validateEdited(content, 'PingRpc', 'response', 'xmlns:rpc="urn:ping"',
          'xmlns:rpc="urn:wrong"'),
        emptyResponse = await validateEdited(content, 'PingRpc', 'response', /<soap:Body>[\s\S]*<\/soap:Body>/,
          '<soap:Body/>');
      expect(accessor.reasons).to.deep.equal(['The accessor a is not a part of the message']);
      expect(renamed.endpoints[0].endpoint).to.equal('POST soap PingRpc');
      expect(renamed.reasons).to.deep.equal(['The rpc wrapper must be named PingRpc, not Other']);
      expect(namespace.reasons).to.deep.equal([
        'The rpc wrapper PingRpcResponse must be in the soap:body namespace "urn:ping"']);
      expect(emptyResponse.reasons).to.deep.equal(['The response body is not a message of the operation']);
    });

  it('does not accept an empty Body for an operation whose message has parts', async function () {
    const withParts = readRepro('i23.wsdl')
        .replace('<wsdl:message name="PingIn"/>', '<wsdl:message name="PingIn"/><wsdl:message name="EchoIn">' +
          '<wsdl:part name="text" type="xsd:string"/></wsdl:message>')
        .replace('xmlns:tns="urn:ping"', 'xmlns:tns="urn:ping" xmlns:xsd="http://www.w3.org/2001/XMLSchema"')
        .replace('<wsdl:operation name="PingDoc"><wsdl:input message="tns:PingIn"/>',
          '<wsdl:operation name="PingDoc"><wsdl:input message="tns:EchoIn"/>'),
      { reasons } = await validateEdited(withParts, 'PingDoc', 'request', /<soap:Body>[\s\S]*<\/soap:Body>/,
        '<soap:Body/>');
    expect(reasons).to.have.length(1);
    expect(reasons[0]).to.match(/^The Body must hold/);
  });
});
