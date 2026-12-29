const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  fs = require('fs'),
  path = require('path'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    isNamespaceWellFormed,
    CORPUS_DIR
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  SOAP11 = 'http://schemas.xmlsoap.org/soap/envelope/',
  SOAP12 = 'http://www.w3.org/2003/05/soap-envelope',
  ENCODING_LABELS = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soapenc="http://schemas.xmlsoap.org/soap/encoding/"',
  // The decision's GetOrder target.
  GET_ORDER_HEADER_FAULT = `<soap:Envelope xmlns:soap="${SOAP11}"><soap:Header>` +
    '<tns:AuthError xmlns:tns="urn:ex"><tns:reason>string</tns:reason></tns:AuthError></soap:Header>' +
    '<soap:Body><soap:Fault><faultcode>soap:Client</faultcode><faultstring>AuthError fault</faultstring>' +
    '</soap:Fault></soap:Body></soap:Envelope>',
  CLEAN_REPROS = ['i25.wsdl', 'i25-outputHeader12.wsdl', 'i25-typeHeader.wsdl', 'i25-headerFault.wsdl',
    'i25-headerFault12.wsdl', 'i25-headerFaultEncoded.wsdl', 'i25-headerFaultDuplicate.wsdl', 'i25-cache.wsdl',
    'i25-cache-swapped.wsdl', 'i25-headerFaultSameElement.wsdl', 'i25-headerFaultComplex.wsdl',
    'i25-duplicateHeaders.wsdl'],
  // Review: an encoded output header in another namespace whose accessor has the same name as the next one.
  SAME_NAME_HEADERS = readRepro('i25-headerFaultEncoded.wsdl')
    .replace('<wsdl:message name="TraceFault">', '<wsdl:message name="T2"><wsdl:part name="session" ' +
      'type="xsd:string"/></wsdl:message><wsdl:message name="TraceFault">')
    .replace('<soap:header message="tns:QuoteOut"', '<soap:header message="tns:T2" part="session" use="encoded" ' +
      'namespace="urn:hdr2" encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"/>' +
      '<soap:header message="tns:QuoteOut"');

/**
 * Removes the XML declaration and the indentation of a generated envelope
 * @param {string} envelope the envelope text
 * @returns {string} the envelope on one line
 */
function flatten(envelope) {
  return String(envelope).replace(/^<\?xml[^>]*\?>\s*/, '').replace(/>\s+</g, '><').trim();
}

/**
 * Returns the Header of an envelope, written on one line
 * @param {string} envelope the envelope text
 * @returns {string} the Header element, undefined when there is none
 */
function getHeader(envelope) {
  const match = (/<([\w.-]+):Header(?:\/>|>[\s\S]*<\/\1:Header>)/).exec(flatten(envelope));
  return match ? match[0] : undefined;
}

/**
 * Converts a WSDL and returns its requests with a name
 * @param {string} content the WSDL text
 * @param {string} name the request name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { requests, result }: the requests of that name and the conversion result
 */
async function getOperations(content, name, requestType) {
  const { result } = await convertWsdl(content, { requestType });
  return { result, requests: getRequests(getCollection(result)).filter((item) => { return item.name === name; }) };
}

/**
 * Converts a WSDL and returns its only request with a name, its envelope and its examples
 * @param {string} content the WSDL text
 * @param {string} name the request name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { request, body, examples, result }
 */
async function getOperation(content, name, requestType) {
  const { result, requests } = await getOperations(content, name, requestType);
  expect(requests, name).to.have.length(1);
  return { result, request: requests[0], body: getRequestBody(requests[0]), examples: getExamples(requests[0]) };
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests, with their examples, against it
 * @param {string} content the WSDL text
 * @param {object} options validation options, and edit: a function that changes a request before validation
 * @returns {Promise<object>} { items, result }: the requests and the validation result
 */
function validateGenerated(content, options = {}) {
  const { edit, ...validationOptions } = options;
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
      { requestType: 'HTTP', ...validationOptions });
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
 * Validates the generated collection of a WSDL with one response of one request replaced by an edited copy
 * @param {string} content the WSDL text
 * @param {string} name the response name
 * @param {RegExp|string} from what to replace in the generated response envelope
 * @param {string} to the replacement
 * @returns {Promise<Array>} the reasons of the mismatches of that response, in detailed mode
 */
async function validateEditedResponse(content, name, from, to) {
  const edit = (item) => {
      const response = item.response.find((candidate) => { return candidate.name === name; });
      return response ? { ...item, response: [{ ...response, body: response.body.replace(from, to) }] } : item;
    },
    { items, result } = await validateGenerated(content, { edit, detailedBlobValidation: true }),
    item = items.find((candidate) => {
      return candidate.response.some((response) => { return response.name === name; });
    }),
    responses = Object.values(result.requests[item.id].endpoints[0].responses);
  expect(responses).to.have.length(1);
  return responses[0].mismatches.map((mismatch) => { return mismatch.reason; });
}

describe('Issue 25: a soap:header writes only its part, and output headers reach the response examples', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('the Header holds only the referenced part, not the multi-part message (i25.wsdl)', async function () {
        const { body } = await getOperation(readRepro('i25.wsdl'), 'PlaceOrder', requestType),
          header = getHeader(body);
        expect(header).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ord"><tns:token>string</tns:token>' +
          '</tns:Auth><tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap:Header>');
        expect(header).to.not.include('<PlaceOrderIn');
        expect(header).to.not.include('<tns:PlaceOrder>');
      });

      it('an output soap:header appears in the response example (i25.wsdl)', async function () {
        const { examples } = await getOperation(readRepro('i25.wsdl'), 'PlaceOrder', requestType);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['PlaceOrder response']);
        expect(flatten(examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Header>` +
          '<tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap:Header><soap:Body>' +
          '<tns:PlaceOrderResult xmlns:tns="urn:ord"><tns:id>string</tns:id></tns:PlaceOrderResult></soap:Body>' +
          '</soap:Envelope>');
      });

      it('an output soap12:header appears in the response example (i25-outputHeader12.wsdl)', async function () {
        const { body, examples } = await getOperation(readRepro('i25-outputHeader12.wsdl'), 'PlaceOrder',
          requestType);
        expect(getHeader(body)).to.equal('<soap12:Header><tns:Auth xmlns:tns="urn:ord"><tns:token>string' +
          '</tns:token></tns:Auth><tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace>' +
          '</soap12:Header>');
        expect(flatten(examples[0].body)).to.equal(`<soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Header>` +
          '<tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap12:Header>' +
          '<soap12:Body><tns:PlaceOrderResult xmlns:tns="urn:ord"><tns:id>string</tns:id></tns:PlaceOrderResult>' +
          '</soap12:Body></soap12:Envelope>');
      });

      it('a single-part header message is unchanged (headers-and-bindings.wsdl Ping)', async function () {
        const { result } = await convertCorpus('headers-and-bindings.wsdl', { requestType }),
          pings = getRequests(getCollection(result)).filter((item) => { return item.name === 'Ping'; });
        // Only DocBinding's Ping declares the header.
        expect(pings.map((item) => { return getHeader(getRequestBody(item)); }).filter(Boolean))
          .to.deep.equal(['<soap:Header><Auth xmlns="urn:acme:svc">string</Auth></soap:Header>']);
      });

      it('an encoded type= header part is qualified with soap:header/@namespace and labelled (LegacyQuote)',
        async function () {
          const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
            headers = getRequests(getCollection(result)).filter((item) => { return item.name === 'LegacyQuote'; })
              .map((item) => { return getHeader(getRequestBody(item)); });
          expect(headers).to.include('<soap:Header><rpc:trace xmlns:rpc="urn:acme:rpc" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:trace></soap:Header>');
          expect(headers).to.include('<soap12:Header><rpc:trace xmlns:rpc="urn:acme:rpc" ' +
            `soap12:encodingStyle="http://www.w3.org/2003/05/soap-encoding" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:trace></soap12:Header>');
        });

      it('encoded type= header parts are qualified in the request and in the response (i25-headerFaultEncoded)',
        async function () {
          const { body, examples } = await getOperation(readRepro('i25-headerFaultEncoded.wsdl'), 'Quote',
            requestType);
          expect(getHeader(body)).to.equal('<soap:Header><rpc:trace xmlns:rpc="urn:hdr" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:trace></soap:Header>');
          expect(getHeader(examples[0].body)).to.equal('<soap:Header><rpc:session xmlns:rpc="urn:hdr" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:session></soap:Header>');
          expect(flatten(body)).to.not.include('<trace');
        });

      it('a literal type= header part is qualified with the namespace of its type (i25-typeHeader)',
        async function () {
          const { body, examples } = await getOperation(readRepro('i25-typeHeader.wsdl'), 'Ping', requestType);
          expect(getHeader(body)).to.equal('<soap:Header><xsd:traceId xmlns:xsd="http://www.w3.org/2001/XMLSchema">' +
            'string</xsd:traceId><tns:context xmlns:tns="urn:typ"><tns:user>string</tns:user><tns:locale>string' +
            '</tns:locale></tns:context></soap:Header>');
          expect(getHeader(examples[0].body)).to.equal('<soap:Header><xsd:traceId ' +
            'xmlns:xsd="http://www.w3.org/2001/XMLSchema">string</xsd:traceId></soap:Header>');
        });

      it('a header part its message does not have gets the issue 2 placeholder', async function () {
        const repro = readRepro('i25.wsdl'),
          multiPart = await getOperation(repro.replace('part="auth" use', 'part="nosuch" use'), 'PlaceOrder',
            requestType),
          singlePart = await getOperation(repro.replace('message="tns:TraceHeader" part="trace"',
            'message="tns:TraceHeader" part="nosuch"'), 'PlaceOrder', requestType),
          output = await getOperation(repro.replace('message="tns:PlaceOrderOut" part="trace"',
            'message="tns:PlaceOrderOut" part="nosuch"'), 'PlaceOrder', requestType);
        expect(getHeader(multiPart.body)).to.equal('<soap:Header><nosuch>The element or type could not be found ' +
          'nosuch</nosuch><tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap:Header>');
        expect(getHeader(singlePart.body)).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ord"><tns:token>string' +
          '</tns:token></tns:Auth><nosuch>The element or type could not be found nosuch</nosuch></soap:Header>');
        expect(getHeader(output.examples[0].body)).to.equal('<soap:Header><nosuch>The element or type could not ' +
          'be found nosuch</nosuch></soap:Header>');
      });

      it('writes every header block, also two written with the same name in other namespaces', async function () {
        const { examples } = await getOperation(SAME_NAME_HEADERS, 'Quote', requestType),
          labels = `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:session>';
        expect(getHeader(examples[0].body)).to.equal(`<soap:Header><rpc:session xmlns:rpc="urn:hdr2" ${labels}` +
          `<rpc:session xmlns:rpc="urn:hdr" ${labels}</soap:Header>`);
        expect(isNamespaceWellFormed(examples[0].body)).to.equal(true);
      });

      it('writes a soap:header declared twice once', async function () {
        const repro = readRepro('i25.wsdl'),
          header = '<soap:header message="tns:TraceHeader" part="trace" use="literal"/>',
          { body } = await getOperation(repro.replace(header, header + header), 'PlaceOrder', requestType);
        expect(getHeader(body)).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ord"><tns:token>string</tns:token>' +
          '</tns:Auth><tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap:Header>');
      });

      it('writes a header block once however it is declared again (i25-duplicateHeaders)', async function () {
        const { result } = await convertWsdl(readRepro('i25-duplicateHeaders.wsdl'), { requestType }),
          headers = {};
        getRequests(getCollection(result)).forEach((item) => {
          headers[item.name] = getHeader(getRequestBody(item));
        });
        expect(headers).to.deep.equal({
          Lit: '<soap:Header><tns:Auth xmlns:tns="urn:ex"><tns:token>string</tns:token></tns:Auth></soap:Header>',
          Enc: '<soap:Header><tns:Auth xmlns:tns="urn:ex" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS}>` +
            '<tns:token xsi:type="xsd:string">string</tns:token></tns:Auth></soap:Header>',
          TypeLit: '<soap:Header><xsd:tr xmlns:xsd="http://www.w3.org/2001/XMLSchema">string</xsd:tr></soap:Header>'
        });
      });

      it('writes namespace well-formed envelopes for every issue 25 repro', async function () {
        for (const fileName of CLEAN_REPROS.concat(['i25-headerFaultMissing.wsdl'])) {
          const { result } = await convertWsdl(readRepro(fileName), { requestType });
          getRequests(getCollection(result)).forEach((item) => {
            [getRequestBody(item)].concat(getExamples(item).map((example) => { return example.body; }))
              .forEach((envelope) => { expect(isNamespaceWellFormed(envelope), fileName).to.equal(true); });
          });
          if (requestType === 'SOAP' && fileName !== 'i25-headerFaultMissing.wsdl') {
            expect(result.warnings, fileName).to.deep.equal([]);
          }
        }
      });
    });
  });
});

describe('Issue 25 decision: one fault example per soap:headerfault', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('writes the GetOrder target after the wsdl:fault examples, with status 500', async function () {
        const { examples } = await getOperation(readRepro('i25-headerFault.wsdl'), 'GetOrder', requestType);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['GetOrder response',
          'GetOrder fault - OrderFault', 'GetOrder header fault - AuthError']);
        expect(examples[2].statusCode).to.equal(500);
        expect(flatten(examples[2].body)).to.equal(GET_ORDER_HEADER_FAULT);
      });

      it('leaves the other examples without the request or response headers', async function () {
        const { examples } = await getOperation(readRepro('i25-headerFault.wsdl'), 'GetOrder', requestType);
        expect(flatten(examples[0].body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Body>` +
          '<tns:GetOrderResponse xmlns:tns="urn:ex"><tns:status>string</tns:status></tns:GetOrderResponse>' +
          '</soap:Body></soap:Envelope>');
        expect(getHeader(examples[1].body)).to.equal(undefined);
      });

      it('uses soap12:Sender and the SOAP 1.2 Fault structure for SOAP 1.2, without Detail', async function () {
        const { examples } = await getOperation(readRepro('i25-headerFault12.wsdl'), 'GetOrder', requestType);
        expect(examples[2].name).to.equal('GetOrder header fault - AuthError');
        expect(flatten(examples[2].body)).to.equal(`<soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Header>` +
          '<tns:AuthError xmlns:tns="urn:ex"><tns:reason>string</tns:reason></tns:AuthError></soap12:Header>' +
          '<soap12:Body><soap12:Fault><soap12:Code><soap12:Value>soap12:Sender</soap12:Value></soap12:Code>' +
          '<soap12:Reason><soap12:Text xml:lang="en">AuthError fault</soap12:Text></soap12:Reason></soap12:Fault>' +
          '</soap12:Body></soap12:Envelope>');
      });

      it('labels an encoded header fault and qualifies it with soap:headerfault/@namespace, from input and output',
        async function () {
          const { examples } = await getOperation(readRepro('i25-headerFaultEncoded.wsdl'), 'Quote', requestType);
          expect(examples.map((example) => { return example.name; })).to.deep.equal(['Quote response',
            'Quote header fault - reason', 'Quote header fault - info']);
          expect(getHeader(examples[1].body)).to.equal('<soap:Header><rpc:reason xmlns:rpc="urn:hf" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xsi:type="xsd:string">string</rpc:reason></soap:Header>');
          // HTTP mode samples numbers at random.
          expect(getHeader(examples[2].body).replace(/>\d+</, requestType === 'HTTP' ? '>100<' : '$&')).to.equal(
            '<soap:Header><rpc:info xmlns:rpc="urn:hf" ' +
            `soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ${ENCODING_LABELS} ` +
            'xmlns:tns="urn:enc" xsi:type="tns:ErrorInfo"><code xsi:type="xsd:int">100</code>' +
            '<text xsi:type="xsd:string">string</text></rpc:info></soap:Header>');
          expect(flatten(examples[1].body)).to.include('<soap:Body><soap:Fault><faultcode>soap:Client</faultcode>' +
            '<faultstring>reason fault</faultstring></soap:Fault></soap:Body>');
        });

      it('writes one example per headerfault, also when several headers declare it', async function () {
        const { examples } = await getOperation(readRepro('i25-headerFaultDuplicate.wsdl'), 'GetOrder',
          requestType);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['GetOrder response',
          'GetOrder header fault - AuthError', 'GetOrder header fault - TraceError']);
        expect(getHeader(examples[2].body)).to.equal('<soap:Header><tns:TraceError xmlns:tns="urn:ex">' +
          '<tns:detail>string</tns:detail></tns:TraceError></soap:Header>');
      });

      it('writes one example for header faults of other messages that are the same element', async function () {
        const { examples } = await getOperation(readRepro('i25-headerFaultSameElement.wsdl'), 'GetOrder',
          requestType);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['GetOrder response',
          'GetOrder header fault - AuthError']);
      });

      it('writes a placeholder in the Header of a headerfault that cannot be resolved', async function () {
        const { examples, result } = await getOperation(readRepro('i25-headerFaultMissing.wsdl'), 'GetOrder',
          requestType);
        expect(examples.map((example) => { return example.name; })).to.deep.equal(['GetOrder response',
          'GetOrder header fault - NoSuchMsg', 'GetOrder header fault - nosuch',
          'GetOrder header fault - MissingError']);
        expect(examples.slice(1).map((example) => { return getHeader(example.body); })).to.deep.equal([
          '<soap:Header><tns:NoSuchMsg xmlns:tns="urn:ex">The element or type could not be found tns:NoSuchMsg' +
            '</tns:NoSuchMsg></soap:Header>',
          '<soap:Header><nosuch>The element or type could not be found nosuch</nosuch></soap:Header>',
          '<soap:Header><tns:MissingError xmlns:tns="urn:ex">The element or type could not be found ' +
            'tns:MissingError</tns:MissingError></soap:Header>'
        ]);
        if (requestType === 'SOAP') {
          // Since issues 32 and 33 the message, part or element that does not resolve is what is reported.
          expect(result.warnings).to.deep.equal([
            { code: 'MESSAGE_NOT_FOUND', message: 'The soap:headerfault of the input of operation "GetOrder" in ' +
              'binding "OrderBinding" references message "tns:NoSuchMsg", which is not defined. Defined messages: ' +
              'GetOrderIn, GetOrderOut, AuthHeader, AuthErrorMsg, BrokenErrorMsg. The generated XML contains a ' +
              'placeholder.', binding: 'OrderBinding', operation: 'GetOrder', wsdlMessage: 'tns:NoSuchMsg' },
            { code: 'PART_NOT_FOUND', message: 'The soap:headerfault of the input of operation "GetOrder" in ' +
              'binding "OrderBinding" references part "nosuch" of message "tns:AuthErrorMsg", which has no part of ' +
              'that name. Parts of the message: error. The generated XML contains a placeholder.',
            binding: 'OrderBinding', operation: 'GetOrder', wsdlMessage: 'tns:AuthErrorMsg', part: 'nosuch' },
            { code: 'PART_ELEMENT_NOT_FOUND', message: 'The soap:headerfault message "tns:BrokenErrorMsg" of ' +
              'operation "GetOrder" has a part whose schema element "MissingError" is not defined. The generated ' +
              'XML contains a placeholder.', binding: 'OrderBinding', operation: 'GetOrder',
            wsdlMessage: 'tns:BrokenErrorMsg' }
          ]);
        }
      });

      it('gives the header fault example of headers-and-bindings Ping', async function () {
        const { result } = await convertCorpus('headers-and-bindings.wsdl', { requestType }),
          ping = getRequests(getCollection(result)).find((item) => {
            return item.name === 'Ping' && getExamples(item).some((example) => {
              return example.name === 'Ping header fault - AuthFault';
            });
          }),
          example = getExamples(ping).find((candidate) => {
            return candidate.name === 'Ping header fault - AuthFault';
          });
        expect(flatten(example.body)).to.equal(`<soap:Envelope xmlns:soap="${SOAP11}"><soap:Header>` +
          '<AuthFault xmlns="urn:acme:svc">string</AuthFault></soap:Header><soap:Body><soap:Fault>' +
          '<faultcode>soap:Client</faultcode><faultstring>AuthFault fault</faultstring></soap:Fault></soap:Body>' +
          '</soap:Envelope>');
      });
    });
  });

  it('SOAP mode: a header fault example is a soap-example with the request of the operation', async function () {
    const { request, examples } = await getOperation(readRepro('i25-headerFault.wsdl'), 'GetOrder', 'SOAP'),
      example = examples[2].raw;
    expect(example.$kind).to.equal('soap-example');
    expect(example.response.statusText).to.equal('Internal Server Error');
    expect(example.response.headers).to.deep.equal([{ key: 'Content-Type', value: 'text/xml; charset=utf-8' }]);
    expect(example.request.body.content).to.equal(request.body.content);
  });

  it('HTTP mode: a header fault example is a v2.1 response like the other fault examples', async function () {
    const { examples } = await getOperation(readRepro('i25-headerFault.wsdl'), 'GetOrder', 'HTTP'),
      fault = examples[1].raw,
      headerFault = examples[2].raw;
    expect(headerFault.status).to.equal('not OK');
    expect(headerFault.originalRequest.body).to.deep.equal(fault.originalRequest.body);
    expect(headerFault.header).to.deep.equal(fault.header);
  });
});

describe('Issue 25: output headers and header faults are part of the envelope cache key', function () {
  MODES.forEach((requestType) => {
    it(`${requestType} mode: operations sharing their messages keep their own headers in either order`,
      async function () {
        const shapes = [];
        for (const fileName of ['i25-cache.wsdl', 'i25-cache-swapped.wsdl']) {
          const { result } = await convertWsdl(readRepro(fileName), { requestType }),
            byName = {};
          getRequests(getCollection(result)).forEach((item) => {
            byName[item.name] = { request: getRequestBody(item), examples: getExamples(item).map((example) => {
              return [example.name, example.body];
            }) };
          });
          shapes.push(byName);
        }
        expect(shapes[0]).to.deep.equal(shapes[1]);
        expect(getHeader(shapes[0].Traced.examples[0][1])).to.equal('<soap:Header><tns:Trace xmlns:tns="urn:cache">' +
          '<tns:traceId>string</tns:traceId></tns:Trace></soap:Header>');
        expect(getHeader(shapes[0].Plain.examples[0][1])).to.equal(undefined);
        expect(shapes[0].Traced.examples.map(([name]) => { return name; })).to.deep.equal(['Traced response',
          'Traced header fault - TraceError']);
        expect(shapes[0].Plain.examples.map(([name]) => { return name; })).to.deep.equal(['Plain response']);
        expect(shapes[0].Plain.request).to.equal(shapes[0].Traced.request);
      });
  });
});

describe('Issue 25: generated header bodies validate against their WSDL', function () {
  CLEAN_REPROS.concat(['envelope-styles']).forEach((fileName) => {
    it(`matches every generated request and example of ${fileName} without a mismatch`, async function () {
      const content = fileName === 'envelope-styles' ?
          fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8') :
          readRepro(fileName),
        { items, result } = await validateGenerated(content),
        checked = fileName === 'envelope-styles' ? items.filter((item) => { return item.name === 'PlaceOrder'; }) :
          items;
      expect(checked).to.not.be.empty;
      checked.forEach((item) => {
        const endpoints = result.requests[item.id].endpoints;
        expect(endpoints, item.name).to.have.length(1);
        expect(endpoints[0].mismatches, item.name).to.deep.equal([]);
        expect(Object.keys(endpoints[0].responses)).to.have.length(item.response.length);
        Object.values(endpoints[0].responses).forEach((response) => {
          expect(response.mismatches, item.name).to.deep.equal([]);
        });
      });
    });
  });

  it('reports a Fault whose Header holds no header fault element as no message of the operation', async function () {
    expect(await validateEditedResponse(readRepro('i25-headerFault.wsdl'), 'GetOrder header fault - AuthError',
      /<tns:AuthError[\s\S]*<\/tns:AuthError>/, '<tns:Auth xmlns:tns="urn:ex"><tns:token>t</tns:token></tns:Auth>'))
      .to.deep.equal(['The response body is not a message of the operation']);
  });

  it('reports a header fault whose Fault has a detail, or whose Body holds more than the Fault', async function () {
    const content = readRepro('i25-headerFault.wsdl'),
      name = 'GetOrder header fault - AuthError';
    expect(await validateEditedResponse(content, name, '</faultstring>', '</faultstring><detail/>'))
      .to.deep.equal(['The Fault of a header fault must have no detail']);
    expect(await validateEditedResponse(content, name, '</soap:Fault>', '</soap:Fault><x/>'))
      .to.deep.equal([`The Body of a header fault must hold only a Fault in "${SOAP11}"`]);
  });

  it('suggests the generated header fault envelope as the fix', async function () {
    const content = readRepro('i25-headerFault.wsdl'),
      name = 'GetOrder header fault - AuthError',
      edit = (item) => {
        const response = item.response.find((candidate) => { return candidate.name === name; });
        return response ? { ...item, response: [{ ...response, body: response.body.replace('</faultstring>',
          '</faultstring><detail/>') }] } : item;
      },
      { items, result } = await validateGenerated(content, { edit, detailedBlobValidation: true,
        suggestAvailableFixes: true }),
      item = items.find((candidate) => { return candidate.name === 'GetOrder'; }),
      [mismatch] = Object.values(result.requests[item.id].endpoints[0].responses)[0].mismatches;
    expect(mismatch.suggestedFix.key).to.equal('//soap:Body');
    expect(mismatch.suggestedFix.actualValue).to.include('<detail/>');
    expect(flatten(mismatch.suggestedFix.suggestedValue)).to.equal(GET_ORDER_HEADER_FAULT);
  });

  it('accepts other header blocks next to the header fault element', async function () {
    expect(await validateEditedResponse(readRepro('i25-headerFault.wsdl'), 'GetOrder header fault - AuthError',
      '</soap:Header>', '<w:Security xmlns:w="urn:wsse"/></soap:Header>')).to.deep.equal([]);
  });

  it('reports a header fault element written twice', async function () {
    expect(await validateEditedResponse(readRepro('i25-headerFault.wsdl'), 'GetOrder header fault - AuthError',
      /(<tns:AuthError[\s\S]*<\/tns:AuthError>)/, '$1$1')).to.deep.equal(['The Header of a header fault must hold ' +
      'one of AuthError ("urn:ex"), once, not AuthError ("urn:ex"), AuthError ("urn:ex")']);
  });

  it('reports a Fault without a header fault element as no message of the operation, as before', async function () {
    expect(await validateEditedResponse(readRepro('i25-headerFault.wsdl'), 'GetOrder header fault - AuthError',
      /<soap:Header>[\s\S]*<\/soap:Header>/, ''))
      .to.deep.equal(['The response body is not a message of the operation']);
  });

  it('checks the fields of a header fault of a complex type= part against its type', async function () {
    const content = readRepro('i25-headerFaultEncoded.wsdl'),
      name = 'Quote header fault - info';
    expect(await validateEditedResponse(content, name, /<code [^>]*>[^<]*<\/code>/,
      '<bogus>zzz</bogus><code>notint</code>')).to.deep.equal([
      'The element bogus (no namespace) is not a field of the type ErrorInfo of part info']);
    expect(await validateEditedResponse(content, name, /(<code [^>]*>)[^<]*</, '$1notint<')).to.deep.equal([
      'Element \'code\': \'notint\' is not a valid value of the atomic type \'xs:int\'.\n']);
  });

  it('checks that each field of a complex type= header fault is one of the type, in its namespace', async function () {
    const content = readRepro('i25-headerFaultComplex.wsdl'),
      name = 'Op header fault - ctx';
    expect(await validateEditedResponse(content, name, /<(\/?)tns:(user|n)>/g, '<$1$2>')).to.deep.equal([
      'The element user (no namespace) is not a field of the type Ctx of part ctx',
      'The element n (no namespace) is not a field of the type Ctx of part ctx']);
    expect(await validateEditedResponse(content, name, /<tns:n>[^<]*<\/tns:n>/, '')).to.deep.equal([
      'The Header (the fields of type Ctx): Missing child element(s). Expected is ( n ).\n']);
  });

  it('reports a header fault element that does not match its schema', async function () {
    expect(await validateEditedResponse(readRepro('i25-headerFault.wsdl'), 'GetOrder header fault - AuthError',
      '<tns:reason>string</tns:reason>', '<tns:other>string</tns:other>'))
      .to.deep.equal(['Element \'other\': This element is not expected. Expected is ( reason ).\n']);
  });

  it('checks the value of a header fault of a built-in type', async function () {
    const content = readRepro('i25-headerFaultEncoded.wsdl').replace(
      '<wsdl:part name="reason" type="xsd:string"/>', '<wsdl:part name="reason" type="xsd:int"/>');
    expect(await validateEditedResponse(content, 'Quote header fault - reason', />-?\d+<\/rpc:reason>/,
      '>x</rpc:reason>')).to.deep.equal(['The accessor reason is not a valid xsd:int value: "x"']);
  });
});
