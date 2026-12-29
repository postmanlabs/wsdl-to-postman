const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { WSDLParserFactory } = require('../../../lib/WSDLParserFactory'),
  { getEnvelopeBodyElement } = require('../../../lib/utils/soapBindingMessage'),
  { syncV3Collection } = require('../../../lib/V3CollectionSync'),
  {
    convertWsdl,
    convertCorpus,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    isNamespaceWellFormed,
    CORPUS_DIR
  } = require('./helpers'),
  fs = require('fs'),
  path = require('path'),
  MODES = ['SOAP', 'HTTP'],
  USER_SPEC = path.join(__dirname, '../../data/generationFixes/userSpec/user.wsdl'),
  // Operations whose messages issue 24 reshapes; every other WCF operation keeps its envelope.
  WCF_RESHAPED = /^(MessageRequestReply|MessageContractRequestReply.*)$/;

/**
 * Removes the XML declaration and the indentation of a generated envelope; HTTP mode samples random numbers
 * @param {string} envelope the envelope text
 * @param {string} requestType SOAP or HTTP
 * @returns {string} the envelope on one line
 */
function flatten(envelope, requestType = 'SOAP') {
  const text = String(envelope).replace(/^<\?xml[^>]*\?>\s*/, '').replace(/>\s+</g, '><').trim();
  return requestType === 'HTTP' ? text.replace(/>-?\d+(\.\d+)?</g, '>N<') : text;
}

/**
 * Returns the Body of an envelope, written on one line
 * @param {string} envelope the envelope text
 * @param {string} requestType SOAP or HTTP
 * @returns {string} the Body element, e.g. <soap:Body>...</soap:Body> or <soap:Body/>
 */
function getBody(envelope, requestType) {
  const match = (/<([\w.-]+):Body(?:\/>|>[\s\S]*<\/\1:Body>)/).exec(flatten(envelope, requestType));
  return match ? match[0] : undefined;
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
 * Converts a WSDL and returns its request with a name
 * @param {string} content the WSDL text
 * @param {string} name the request name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { request, body, response }: the request, its envelope, its first example's envelope
 */
async function getOperation(content, name, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    request = getRequests(getCollection(result)).find((item) => { return item.name === name; }),
    examples = getExamples(request);
  return { request, body: getRequestBody(request), response: examples.length > 0 ? examples[0].body : undefined };
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests, with their examples, against it
 * @param {Array} data folder input [{fileName, content}]
 * @param {object} options validation options, and edit: a function that changes a request before validation
 * @returns {Promise<object>} { items, result }: the requests and the validation result
 */
function validateGenerated(data, options = {}) {
  const { edit, ...validationOptions } = options;
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data }, { requestType: 'HTTP', ...validationOptions });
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
 * Returns the mismatches of the request and of the responses of a validated item
 * @param {object} result the validation result
 * @param {object} item the validated request
 * @returns {object} { endpoints, request, responses }
 */
function getMismatches(result, item) {
  const endpoints = result.requests[item.id].endpoints;
  return {
    endpoints,
    request: endpoints[0] ? endpoints[0].mismatches : undefined,
    responses: endpoints[0] ? Object.values(endpoints[0].responses).map((response) => { return response.mismatches; }) :
      undefined
  };
}

describe('Issue 24: soap:body parts, header-bound parts and MIME parts select what the Body holds', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('soap:body parts selects the body part of the request and of the response (parts.wsdl)', async function () {
        const { body, response } = await getOperation(readRepro('i24-parts.wsdl'), 'PlaceOrder', requestType);
        expect(getBody(body)).to.equal('<soap:Body><tns:PlaceOrder xmlns:tns="urn:ord"><tns:sku>string</tns:sku>' +
          '</tns:PlaceOrder></soap:Body>');
        expect(getBody(response)).to.equal('<soap:Body><tns:PlaceOrderResult xmlns:tns="urn:ord">' +
          '<tns:id>string</tns:id></tns:PlaceOrderResult></soap:Body>');
        [body, response].forEach((envelope) => {
          expect(getBody(envelope)).to.not.include('PlaceOrderIn');
          expect(getBody(envelope)).to.not.include('PlaceOrderOut');
          expect(getBody(envelope)).to.not.include('<tns:Auth');
          expect(getBody(envelope)).to.not.include('<tns:Trace');
        });
      });

      it('without parts, a part bound to soap:header is in the Header only (decision 1, GetOrder)',
        async function () {
          const { body } = await getOperation(readRepro('i24-noPartsHeader.wsdl'), 'GetOrder', requestType);
          expect(getHeader(body)).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ex"><tns:token>string</tns:token>' +
            '</tns:Auth></soap:Header>');
          expect(getBody(body)).to.equal('<soap:Body><tns:GetOrder xmlns:tns="urn:ex"><tns:id>string</tns:id>' +
            '</tns:GetOrder></soap:Body>');
        });

      it('MIME output keeps only the soap:body part (user.wsdl DownloadDocument)', async function () {
        const { response } = await getOperation(fs.readFileSync(USER_SPEC, 'utf8'), 'DownloadDocument', requestType);
        expect(getBody(response)).to.equal('<soap:Body>' +
          '<tns:DocumentMetadata xmlns:tns="http://example.com/documents"><tns:fileName>string</tns:fileName>' +
          '<tns:contentType>string</tns:contentType>' +
          '<tns:description>string</tns:description></tns:DocumentMetadata></soap:Body>');
        expect(response).to.not.include('DownloadDocumentOutput');
        expect(response).to.not.include('<attachment>');
      });

      it('MIME parts are left out by part name, element= attachment parts too, in input and output',
        async function () {
          const { body, response } = await getOperation(readRepro('i24-mimeOutput.wsdl'), 'Store', requestType);
          expect(getBody(body)).to.equal('<soap:Body><tns:Store xmlns:tns="urn:files"><tns:name>string</tns:name>' +
            '</tns:Store></soap:Body>');
          expect(getBody(response)).to.equal('<soap:Body><tns:Stored xmlns:tns="urn:files"><tns:id>string</tns:id>' +
            '</tns:Stored></soap:Body>');
          expect(body).to.not.include('Blob');
          expect(response).to.not.include('Preview');
        });

      it('multi-part document/literal parts are siblings under Body (rpc-mixed Pair)', async function () {
        const { body } = await getOperation(readRepro('i24-rpcMixed.wsdl'), 'Pair', requestType);
        expect(getBody(body)).to.equal('<soap:Body><t:A xmlns:t="urn:mix:types"><t:x>string</t:x></t:A>' +
          '<t:B xmlns:t="urn:mix:types"><t:y>string</t:y></t:B></soap:Body>');
        expect(body).to.not.include('PairIn');
      });

      it('writes each part once even when two parts are the same element', async function () {
        const content = readRepro('i24-rpcMixed.wsdl').replace('element="t:B"', 'element="t:A"'),
          { body } = await getOperation(content, 'Pair', requestType);
        expect(getBody(body)).to.equal('<soap:Body><t:A xmlns:t="urn:mix:types"><t:x>string</t:x></t:A>' +
          '<t:A xmlns:t="urn:mix:types"><t:x>string</t:x></t:A></soap:Body>');
      });

      it('rpc style wraps exactly the parts soap:body names', async function () {
        const { body, response } = await getOperation(readRepro('i24-rpcMixed.wsdl'), 'PairRpc', requestType);
        expect(getBody(body)).to.equal('<soap:Body><rpc:PairRpc xmlns:rpc="urn:mix:rpc" xmlns:t="urn:mix:types">' +
          '<t:B><t:y>string</t:y></t:B></rpc:PairRpc></soap:Body>');
        expect(getBody(response)).to.equal('<soap:Body><rpc:PairRpcResponse xmlns:rpc="urn:mix:rpc" ' +
          'xmlns:t="urn:mix:types"><t:Done>true</t:Done></rpc:PairRpcResponse></soap:Body>');
      });

      it('parts="" leaves the Body empty, and a part name the message does not have is ignored', async function () {
        const content = readRepro('i24-emptyParts.wsdl'),
          ping = await getOperation(content, 'Ping', requestType),
          unknown = await getOperation(content, 'PingUnknown', requestType);
        expect(getBody(ping.body)).to.equal('<soap:Body/>');
        expect(getBody(ping.response)).to.equal('<soap:Body/>');
        expect(getBody(unknown.body)).to.equal('<soap:Body><tns:Auth xmlns:tns="urn:ord"><tns:token>string' +
          '</tns:token></tns:Auth></soap:Body>');
        expect(getBody(unknown.response)).to.equal('<soap:Body/>');
      });

      it('a document style type= part of a complex type writes its fields directly under Body', async function () {
        const { body } = await getOperation(readRepro('i24-typePart.wsdl'), 'Submit', requestType);
        expect(getBody(body, requestType)).to.equal(flatten('<soap:Body><tns:sku xmlns:tns="urn:doc">string</tns:sku>' +
          '<tns:qty xmlns:tns="urn:doc">100</tns:qty></soap:Body>', requestType));
        expect(body).to.not.include('SubmitIn');
        expect(body).to.not.include('tns:Order');
      });

      it('a document style type= part leaves its unqualified fields in no namespace', async function () {
        const content = readRepro('i24-typePart.wsdl').replace('elementFormDefault="qualified"', ''),
          { body } = await getOperation(content, 'Submit', requestType);
        expect(getBody(body, requestType)).to.equal(flatten('<soap:Body><sku>string</sku><qty>100</qty></soap:Body>',
          requestType));
      });

      it('WCF: NotWrapped parts are siblings in their own namespaces; MessageBody (xs:any) gives an empty Body',
        async function () {
          const { result } = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' }),
            requests = getRequests(getCollection(result)),
            notWrapped = requests.find((item) => { return item.name === 'MessageContractRequestReplyNotWrapped'; }),
            message = requests.find((item) => { return item.name === 'MessageRequestReply'; }),
            notWrappedBody = getBody(getExamples(notWrapped)[0].body, requestType)
              .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, 'DATE');
          expect(notWrappedBody).to.equal(flatten('<soap12:Body><Date_of_Request xmlns="http://tempuri.org/">DATE' +
            '</Date_of_Request><Transaction_Amount xmlns="http://tempuri.org/">100</Transaction_Amount>' +
            '<Customer_Name xmlns="http://mycustomcustomernamespace.com">string</Customer_Name></soap12:Body>',
          requestType));
          expect(getBody(getRequestBody(message))).to.equal('<soap12:Body/>');
          expect(getBody(getExamples(message)[0].body)).to.equal('<soap12:Body/>');
          expect(getRequestBody(message)).to.include('<wsse:Security');
        });

      it('envelope-styles: the header-bound parts are no longer copied into the Body', async function () {
        const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
          requests = getRequests(getCollection(result)),
          placeOrders = requests.filter((item) => { return item.name === 'PlaceOrder'; }),
          legacyQuotes = requests.filter((item) => { return item.name === 'LegacyQuote'; });
        expect(placeOrders).to.not.be.empty;
        expect(legacyQuotes).to.not.be.empty;
        placeOrders.forEach((item) => {
          expect(getBody(getRequestBody(item))).to.not.include('AuthHeader');
          expect(getHeader(getRequestBody(item))).to.include('<tns:AuthHeader xmlns:tns="urn:acme:orders">');
        });
        legacyQuotes.forEach((item) => {
          expect(getBody(getRequestBody(item))).to.not.include('<trace');
          // Issue 25 qualifies the encoded header part with soap:header/@namespace.
          expect(getHeader(getRequestBody(item))).to.match(new RegExp('^<(soap|soap12):Header><rpc:trace ' +
            'xmlns:rpc="urn:acme:rpc" \\1:encodingStyle="[^"]+" [^>]*xsi:type="xsd:string">string</rpc:trace>' +
            '</\\1:Header>$'));
        });
      });

      it('the SwA body part stays the only part in the envelope (user.wsdl UploadDocument)', async function () {
        const { body } = await getOperation(fs.readFileSync(USER_SPEC, 'utf8'), 'UploadDocument', requestType);
        expect(getBody(body)).to.equal('<soap:Body><tns:DocumentMetadata xmlns:tns="http://example.com/documents">' +
          '<tns:fileName>string</tns:fileName><tns:contentType>string</tns:contentType>' +
          '<tns:description>string</tns:description></tns:DocumentMetadata></soap:Body>');
      });

      it('writes namespace well-formed envelopes for every repro', async function () {
        for (const fileName of ['i24-parts.wsdl', 'i24-noPartsHeader.wsdl', 'i24-emptyParts.wsdl',
          'i24-typePart.wsdl', 'i24-rpcMixed.wsdl', 'i24-mimeOutput.wsdl']) {
          const { result } = await convertWsdl(readRepro(fileName), { requestType });
          getRequests(getCollection(result)).forEach((item) => {
            [getRequestBody(item)].concat(getExamples(item).map((example) => { return example.body; }))
              .forEach((envelope) => { expect(isNamespaceWellFormed(envelope), fileName).to.equal(true); });
          });
          if (requestType === 'SOAP') {
            expect(result.warnings, fileName).to.deep.equal([]);
          }
        }
      });
    });
  });

  it('keeps document/literal wrapped messages as they were: the Body is the message element (wcf)',
    async function () {
      const data = readFolder(path.join(CORPUS_DIR, 'wcf'), 'tempuri.org.wsdl'),
        schemaPack = new SchemaPack({ type: 'folder', data }, { requestType: 'SOAP' }),
        status = await new Promise((resolve) => {
          schemaPack.mergeAndValidate((error, result) => { resolve(result); });
        }),
        operations = new WSDLParserFactory().getParser(schemaPack.input.data).getWsdlObject(schemaPack.parsedXML)
          .operationsArray,
        unchanged = operations.filter((operation) => { return !WCF_RESHAPED.test(operation.name); });
      expect(status.result).to.equal(true);
      expect(unchanged).to.have.length.above(50);
      unchanged.forEach((operation) => {
        expect(getEnvelopeBodyElement(operation, true), operation.name).to.equal(operation.input[0]);
        expect(getEnvelopeBodyElement(operation, false), operation.name).to.equal(operation.output[0]);
      });
    });
});

describe('Issue 24 enabler (issue 25 step 1): a soap:header writes only the part it names', function () {
  MODES.forEach((requestType) => {
    it(`${requestType} mode: Auth and Trace in the Header of parts.wsdl, no message element`, async function () {
      const { body } = await getOperation(readRepro('i24-parts.wsdl'), 'PlaceOrder', requestType);
      expect(getHeader(body)).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ord"><tns:token>string</tns:token>' +
        '</tns:Auth><tns:Trace xmlns:tns="urn:ord"><tns:traceId>string</tns:traceId></tns:Trace></soap:Header>');
    });

    it(`${requestType} mode: a header part that cannot be resolved gets a placeholder`, async function () {
      const repro = readRepro('i24-noPartsHeader.wsdl'),
        unknownPart = await getOperation(repro.replace('part="auth" use', 'part="nosuch" use'), 'GetOrder',
          requestType),
        missingElement = await getOperation(repro.replace('element="tns:Auth"', 'element="tns:Missing"'), 'GetOrder',
          requestType);
      expect(getHeader(unknownPart.body)).to.equal('<soap:Header><nosuch>The element or type could not be found ' +
        'nosuch</nosuch></soap:Header>');
      expect(getHeader(missingElement.body)).to.equal('<soap:Header><tns:Missing xmlns:tns="urn:ex">The element or ' +
        'type could not be found tns:Missing</tns:Missing></soap:Header>');
      expect(getBody(missingElement.body)).to.equal('<soap:Body><tns:GetOrder xmlns:tns="urn:ex"><tns:id>string' +
        '</tns:id></tns:GetOrder></soap:Body>');
    });
  });
});

describe('Issue 24: generated attachment Content-IDs follow WS-I Attachments Profile R2933 (decision 2)', function () {
  it('names each attachment <part>=<n>@postman, n its position in the request (user.wsdl UploadDocument)',
    async function () {
      const { request } = await getOperation(fs.readFileSync(USER_SPEC, 'utf8'), 'UploadDocument', 'SOAP');
      expect(request.body.attachments).to.deep.equal([
        { cid: 'attachment=1@postman', contentType: 'application/octet-stream' }
      ]);
      expect(request.settings.attachmentMode).to.equal('swa');
      expect(request.examples[0].request.body.attachments).to.deep.equal(request.body.attachments);
    });

  it('numbers several attachments in order and gives the same cids on every conversion', async function () {
    const content = readRepro('i24-mimeOutput.wsdl'),
      first = await getOperation(content, 'Store', 'SOAP'),
      second = await getOperation(content, 'Store', 'SOAP');
    expect(first.request.body.attachments).to.deep.equal([
      { cid: 'file=1@postman', contentType: 'application/octet-stream' },
      { cid: 'sig=2@postman', contentType: 'application/pkcs7-signature' }
    ]);
    expect(second.request.body.attachments).to.deep.equal(first.request.body.attachments);
  });

  it('gives a response example no attachment rows: the v3 soap-example response body holds only content',
    async function () {
      const { request } = await getOperation(readRepro('i24-mimeOutput.wsdl'), 'Store', 'SOAP');
      expect(Object.keys(request.examples[0].response.body)).to.deep.equal(['content']);
    });

  it('keeps user-edited attachment rows of a collection generated with bare part names as cids', async function () {
    const content = readRepro('i24-mimeOutput.wsdl'),
      { result } = await convertWsdl(content, { requestType: 'SOAP' }),
      latest = getCollection(result),
      existing = structuredClone(latest),
      store = getRequests(existing).find((item) => { return item.name === 'Store'; });
    store.id = 'store-id';
    store.body.attachments = [
      { cid: 'sig', src: 'sig.p7s', disabled: true },
      { cid: 'file', src: 'postman-cloud:///file-1', contentType: 'image/png', description: 'Scan' },
      { cid: 'extra', src: 'extra.bin' }
    ];
    expect(getRequests(syncV3Collection({ collection: latest }, { collection: existing }).collection)
      .find((item) => { return item.id === 'store-id'; }).body.attachments).to.deep.equal([
      { cid: 'file=1@postman', src: 'postman-cloud:///file-1', contentType: 'application/octet-stream',
        description: 'Scan' },
      { cid: 'sig=2@postman', src: 'sig.p7s', disabled: true, contentType: 'application/pkcs7-signature' },
      { cid: 'extra', src: 'extra.bin' }
    ]);
  });

  it('keeps an attachment row whose part moved to another position', async function () {
    const content = readRepro('i24-mimeOutput.wsdl'),
      { result } = await convertWsdl(content, { requestType: 'SOAP' }),
      latest = getCollection(result),
      existing = structuredClone(latest),
      store = getRequests(existing).find((item) => { return item.name === 'Store'; });
    store.id = 'store-id';
    store.body.attachments = [{ cid: 'sig=1@postman', src: 'sig.p7s' }];
    expect(getRequests(syncV3Collection({ collection: latest }, { collection: existing }).collection)
      .find((item) => { return item.id === 'store-id'; }).body.attachments).to.deep.equal([
      { cid: 'file=1@postman', contentType: 'application/octet-stream' },
      { cid: 'sig=2@postman', src: 'sig.p7s', contentType: 'application/pkcs7-signature' }
    ]);
  });
});

describe('Issue 24: generated bodies validate against their WSDL', function () {
  [
    ['i24-parts', [{ fileName: '/s.wsdl', content: readRepro('i24-parts.wsdl') }]],
    ['i24-noPartsHeader', [{ fileName: '/s.wsdl', content: readRepro('i24-noPartsHeader.wsdl') }]],
    ['i24-emptyParts', [{ fileName: '/s.wsdl', content: readRepro('i24-emptyParts.wsdl') }]],
    ['i24-typePart', [{ fileName: '/s.wsdl', content: readRepro('i24-typePart.wsdl') }]],
    ['i24-rpcMixed', [{ fileName: '/s.wsdl', content: readRepro('i24-rpcMixed.wsdl') }]],
    ['i24-mimeOutput', [{ fileName: '/s.wsdl', content: readRepro('i24-mimeOutput.wsdl') }]],
    ['user.wsdl', [{ fileName: '/s.wsdl', content: fs.readFileSync(USER_SPEC, 'utf8') }]],
    ['envelope-styles PlaceOrder and Lookup', [{ fileName: '/s.wsdl',
      content: fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8') }], /^(PlaceOrder|Lookup)$/],
    ['wcf MessageRequestReply', readFolder(path.join(CORPUS_DIR, 'wcf'), 'tempuri.org.wsdl'), /^MessageRequestReply$/]
  ].forEach(([name, data, names]) => {
    it(`matches every generated request of ${name} to its operation, without a mismatch`, async function () {
      const { items, result } = await validateGenerated(data),
        checked = items.filter((item) => { return !names || names.test(item.name); });
      expect(checked).to.not.be.empty;
      checked.forEach((item) => {
        const { endpoints, request, responses } = getMismatches(result, item);
        expect(endpoints, item.name).to.have.length(1);
        expect(endpoints[0].endpoint, item.name).to.match(new RegExp(` ${item.name}$`));
        expect(request, item.name).to.deep.equal([]);
        responses.forEach((mismatches) => { expect(mismatches, item.name).to.deep.equal([]); });
      });
    });
  });

  it('reports a wrong field in one part of a Body of several parts, with its reason in detailed mode',
    async function () {
      const data = [{ fileName: '/s.wsdl', content: readRepro('i24-rpcMixed.wsdl') }],
        edit = (item) => {
          return item.name !== 'Pair' ? item : { ...item, response: [], request: { ...item.request,
            body: { ...item.request.body, raw: item.request.body.raw.replace('<t:y>string</t:y>', '<t:z>1</t:z>') } } };
        },
        plain = await validateGenerated(data, { edit }),
        detailed = await validateGenerated(data, { edit, detailedBlobValidation: true }),
        pair = (validation) => { return validation.items.find((item) => { return item.name === 'Pair'; }); };
      expect(getMismatches(plain.result, pair(plain)).request.map((mismatch) => { return mismatch.reason; }))
        .to.deep.equal(['The request body didn\'t match the specified schema']);
      expect(getMismatches(detailed.result, pair(detailed)).request.map((mismatch) => { return mismatch.reason; }))
        .to.deep.equal(['Element \'z\': This element is not expected. Expected is ( y ).\n']);
    });

  it('reports a Body that lacks one of its parts', async function () {
    const data = [{ fileName: '/s.wsdl', content: readRepro('i24-rpcMixed.wsdl') }],
      edit = (item) => {
        return item.name !== 'Pair' ? item : { ...item, response: [], request: { ...item.request,
          body: { ...item.request.body, raw: item.request.body.raw.replace(/<t:B [\s\S]*<\/t:B>/, '') } } };
      },
      { items, result } = await validateGenerated(data, { edit });
    expect(getMismatches(result, items.find((item) => { return item.name === 'Pair'; })).request).to.have.length(1);
  });
});

/**
 * Validates, in place of a generated request or of its first response example, an edited copy, in HTTP mode
 * @param {string} content the WSDL text
 * @param {string} name the operation name
 * @param {string} side request or response
 * @param {RegExp|string} from what to replace in the generated envelope
 * @param {string} to the replacement
 * @param {object} options validation options
 * @returns {Promise<Array>} the reasons of the mismatches of that side
 */
async function validateEdited(content, name, side, from, to, options = {}) {
  const edit = (item) => {
      if (item.name !== name) {
        return item;
      }
      return side === 'request' ?
        { ...item, response: [], request: { ...item.request, body: { ...item.request.body,
          raw: item.request.body.raw.replace(from, to) } } } :
        { ...item, response: [{ ...item.response[0], body: item.response[0].body.replace(from, to) }] };
    },
    { items, result } = await validateGenerated([{ fileName: '/s.wsdl', content }], { edit, ...options }),
    { request, responses } = getMismatches(result, items.find((item) => { return item.name === name; }));
  return (side === 'request' ? request : responses[0]).map((mismatch) => { return mismatch.reason; });
}

describe('Issue 24: the validator accepts only the Body the binding selects', function () {
  const DETAILED = { detailedBlobValidation: true },
    TYPE_PART = readRepro('i24-typePart.wsdl'),
    // The output is a type= part of the same complex type.
    TYPE_PART_OUTPUT = TYPE_PART.replace('<wsdl:part name="receipt" element="tns:Receipt"/>',
      '<wsdl:part name="receipt" type="tns:Order"/>'),
    ONE_FIELD = TYPE_PART.replace('<xsd:element name="qty" type="xsd:int"/>', ''),
    // The auth part is both in the Body (soap:body parts) and in the Header.
    BOTH = readRepro('i24-parts.wsdl').replace('<soap:body parts="body" use="literal"/>',
      '<soap:body parts="body auth" use="literal"/>');

  [
    ['the fields of a document style type= part (request)', TYPE_PART, 'Submit'],
    ['the fields of a document style type= part (response)', TYPE_PART_OUTPUT, 'Submit'],
    ['a type= part with one field', ONE_FIELD, 'Submit'],
    ['a part both in the Body and in the Header', BOTH, 'PlaceOrder'],
    ['a soap:header next to soap:body in a mime:part', readRepro('i24-mimeHeader.wsdl'), 'GetOrder']
  ].forEach(([name, content, operation]) => {
    it(`accepts the generated envelope of ${name}`, async function () {
      expect(await validateEdited(content, operation, 'request', /^$/, '')).to.deep.equal([]);
      expect(await validateEdited(content, operation, 'response', /^$/, '')).to.deep.equal([]);
    });
  });

  it('checks the fields of a type= part against its type', async function () {
    const fields = /<tns:sku[\s\S]*<\/tns:qty>/;
    expect(await validateEdited(TYPE_PART, 'Submit', 'request', fields,
      '<evil:Anything xmlns:evil="urn:evil">x</evil:Anything>', DETAILED)).to.deep.equal([
      'The element Anything ("urn:evil") is not a field of the type Order of part order']);
    expect(await validateEdited(TYPE_PART, 'Submit', 'request', /<soap:Body>[\s\S]*<\/soap:Body>/, '<soap:Body/>',
      DETAILED)).to.deep.equal([
      'The Body (the fields of type Order): Missing child element(s). Expected is ( sku ).\n']);
    expect(await validateEdited(TYPE_PART, 'Submit', 'request', '>100<', '>notanint<', DETAILED)).to.deep.equal([
      'Element \'qty\': \'notanint\' is not a valid value of the atomic type \'xs:int\'.\n']);
    expect(await validateEdited(TYPE_PART, 'Submit', 'request', '</soap:Body>',
      '<tns:bogus xmlns:tns="urn:doc"/></soap:Body>', DETAILED)).to.deep.equal([
      'The element bogus ("urn:doc") is not a field of the type Order of part order']);
    expect(await validateEdited(TYPE_PART_OUTPUT, 'Submit', 'response', /<tns:qty[^>]*>100<\/tns:qty>/, '',
      DETAILED)).to.deep.equal([
      'The Body (the fields of type Order): Missing child element(s). Expected is ( qty ).\n']);
    expect(await validateEdited(TYPE_PART, 'Submit', 'request', '>100<', '>notanint<')).to.deep.equal([
      'The request body didn\'t match the specified schema']);
  });

  it('rejects the message-named wrapper and checks only the children of Body', async function () {
    const parts = readRepro('i24-parts.wsdl');
    expect(await validateEdited(parts, 'PlaceOrder', 'request', /<soap:Body>[\s\S]*<\/soap:Body>/,
      '<soap:Body><PlaceOrderIn xmlns:tns="urn:ord"><tns:PlaceOrder><tns:sku>string</tns:sku></tns:PlaceOrder>' +
      '<tns:Auth><tns:token>string</tns:token></tns:Auth></PlaceOrderIn></soap:Body>', DETAILED)).to.deep.equal([
      'The Body must hold PlaceOrder ("urn:ord"), in that order and nothing else, not PlaceOrderIn (no namespace)']);
    // The Header holds a copy of the part, which does not stand for the one missing from Body.
    expect(await validateEdited(BOTH, 'PlaceOrder', 'request', /(<soap:Body>[\s\S]*)<tns:Auth [\s\S]*<\/tns:Auth>/,
      '$1', DETAILED)).to.deep.equal(['The Body must hold PlaceOrder ("urn:ord"), Auth ("urn:ord"), in that order ' +
      'and nothing else, not PlaceOrder ("urn:ord")']);
  });

  it('rejects a part added, written twice or out of order in a Body of several parts', async function () {
    const pair = readRepro('i24-rpcMixed.wsdl'),
      expected = 'The Body must hold A ("urn:mix:types"), B ("urn:mix:types"), in that order and nothing else, not ';
    expect(await validateEdited(pair, 'Pair', 'request', '</soap:Body>', '<t:C xmlns:t="urn:mix:types"/></soap:Body>',
      DETAILED)).to.deep.equal([expected + 'A ("urn:mix:types"), B ("urn:mix:types"), C ("urn:mix:types")']);
    expect(await validateEdited(pair, 'Pair', 'request', /(<t:B [\s\S]*<\/t:B>)/, '$1$1', DETAILED)).to.deep.equal([
      expected + 'A ("urn:mix:types"), B ("urn:mix:types"), B ("urn:mix:types")']);
    expect(await validateEdited(pair, 'Pair', 'request', /(<t:A [\s\S]*<\/t:A>)\s*(<t:B [\s\S]*<\/t:B>)/, '$2$1',
      DETAILED)).to.deep.equal([expected + 'B ("urn:mix:types"), A ("urn:mix:types")']);
  });

  it('rejects a part in another namespace or unqualified', async function () {
    const parts = readRepro('i24-parts.wsdl');
    expect(await validateEdited(parts, 'PlaceOrder', 'request', '<tns:PlaceOrder xmlns:tns="urn:ord">',
      '<tns:PlaceOrder xmlns:tns="urn:WRONG">', DETAILED)).to.deep.equal([
      'The element PlaceOrder must be in namespace "urn:ord", not in "urn:WRONG"']);
    expect(await validateEdited(parts, 'PlaceOrder', 'request',
      /<tns:PlaceOrder xmlns:tns="urn:ord">([\s\S]*)<\/tns:PlaceOrder>/, '<PlaceOrder>$1</PlaceOrder>', DETAILED))
      .to.deep.equal(['The element PlaceOrder must be in namespace "urn:ord", not unqualified']);
    expect(await validateEdited(fs.readFileSync(USER_SPEC, 'utf8'), 'DownloadDocument', 'response',
      'xmlns:tns="http://example.com/documents"', 'xmlns:tns="urn:wrong"', DETAILED)).to.deep.equal([
      'The element DocumentMetadata must be in namespace "http://example.com/documents", not in "urn:wrong"']);
  });

  it('requires an empty Body where the binding selects no part, and never names an operation by it',
    async function () {
      const twoEmpty = readRepro('i24-twoEmpty.wsdl'),
        data = [{ fileName: '/s.wsdl', content: twoEmpty }],
        onlyOpA = await validateGenerated(data, { edit: (item) => { return item; } }),
        opA = onlyOpA.items.find((item) => { return item.name === 'OpA'; }),
        unknown = { ...opA, response: [], request: { ...opA.request, url: 'http://other/x',
          header: (opA.request.header || []).filter((header) => { return header.key !== 'SOAPAction'; }) } },
        validate = (items) => {
          return new Promise((resolve, reject) => {
            const schemaPack = new SchemaPack({ type: 'string', data: twoEmpty }, { requestType: 'HTTP' });
            schemaPack.validateTransaction(items, (error, result) => {
              return error ? reject(error) : resolve(result);
            });
          });
        },
        kept = await validate([opA]),
        unmatched = await validate([unknown]);
      expect(kept.missingEndpoints.map((missing) => { return missing.endpoint; })).to.deep.equal(['POST soap OpB']);
      expect(unmatched.requests[unknown.id].endpoints).to.deep.equal([]);
      expect(await validateEdited(readRepro('i24-emptyParts.wsdl'), 'Ping', 'request', '<soap:Body/>',
        '<soap:Body><tns:Ping xmlns:tns="urn:ord"><tns:note>x</tns:note></tns:Ping></soap:Body>', DETAILED))
        .to.deep.equal(['The Body must be empty, not hold Ping ("urn:ord")']);
    });

  it('allows in an rpc wrapper only the parts the binding puts in the Body, and nothing next to it',
    async function () {
      const envelopeStyles = fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8'),
        pair = readRepro('i24-rpcMixed.wsdl');
      expect(await validateEdited(pair, 'PairRpc', 'request', '<t:B>', '<t:A><t:x>string</t:x></t:A><t:B>', DETAILED))
        .to.deep.equal(['The accessor A is not a part of the message']);
      expect(await validateEdited(envelopeStyles, 'LegacyQuote', 'request', '</rpc:LegacyQuote>',
        '<trace xsi:type="xsd:string">string</trace></rpc:LegacyQuote>', DETAILED)).to.deep.equal([
        'The accessor trace is not a part of the message']);
      expect(await validateEdited(pair, 'PairRpc', 'request', /rpc:PairRpc/g, 'rpc:Other', DETAILED)).to.deep.equal([
        'The rpc wrapper must be named PairRpc, not Other']);
      expect(await validateEdited(pair, 'PairRpc', 'request', '</soap:Body>',
        '<t:A xmlns:t="urn:mix:types"><t:x>string</t:x></t:A></soap:Body>', DETAILED)).to.deep.equal([
        'The Body must hold only the rpc wrapper PairRpc and the values it refers to, not also A']);
    });
});

describe('Issue 24 review: a soap:header next to soap:body in a mime:part is a header', function () {
  MODES.forEach((requestType) => {
    it(`${requestType} mode: Auth is in the Header only`, async function () {
      const { body } = await getOperation(readRepro('i24-mimeHeader.wsdl'), 'GetOrder', requestType);
      expect(getHeader(body)).to.equal('<soap:Header><tns:Auth xmlns:tns="urn:ex"><tns:token>string</tns:token>' +
        '</tns:Auth></soap:Header>');
      expect(getBody(body)).to.equal('<soap:Body><tns:GetOrder xmlns:tns="urn:ex"><tns:id>string</tns:id>' +
        '</tns:GetOrder></soap:Body>');
    });
  });
});

describe('Issue 24: Body holds nothing but its parts', function () {
  const DETAILED = { detailedBlobValidation: true },
    ENVELOPE_STYLES = fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8'),
    WRAPPER_END = '</rpc:LegacyQuote>',
    ONLY_WRAPPER = 'The Body must hold only the rpc wrapper LegacyQuote and the values it refers to, not also ';

  it('rejects an element with an id next to an rpc wrapper that no href refers to', async function () {
    expect(await validateEdited(ENVELOPE_STYLES, 'LegacyQuote', 'request', WRAPPER_END,
      WRAPPER_END + '<trace id="m1" xsi:type="xsd:string">string</trace>', DETAILED)).to.deep.equal([
      ONLY_WRAPPER + 'trace']);
    expect(await validateEdited(ENVELOPE_STYLES, 'LegacyQuote', 'request', WRAPPER_END,
      WRAPPER_END + '<evil:Drop xmlns:evil="urn:evil" id="x"><evil:all/></evil:Drop>', DETAILED)).to.deep.equal([
      ONLY_WRAPPER + 'Drop']);
  });

  it('rejects an href to an id no element of Body has', async function () {
    expect(await validateEdited(ENVELOPE_STYLES, 'LegacyQuote', 'request', /<flag[^>]*>true<\/flag>/,
      '<flag href="#nowhere"/>', DETAILED)).to.deep.equal(['The reference #nowhere names no element of the Body']);
  });

  it('accepts multi-reference values an accessor refers to, directly or through another value', async function () {
    expect(await validateEdited(ENVELOPE_STYLES, 'LegacyQuote', 'request',
      /<flag[^>]*>true<\/flag>([\s\S]*)<\/rpc:LegacyQuote>/,
      '<flag href="#m1"/>$1</rpc:LegacyQuote><value id="m1" xsi:type="xsd:boolean">true</value>', DETAILED))
      .to.deep.equal([]);
    expect(await validateEdited(ENVELOPE_STYLES, 'LegacyQuote', 'request',
      /<address xsi:type="enc:Address">[\s\S]*?<\/address>([\s\S]*)<\/rpc:LegacyQuote>/,
      '<address href="#a1"/>$1</rpc:LegacyQuote><value id="a1" xsi:type="enc:Address"><street href="#s1"/>' +
      '<zip xsi:type="xsd:int">100</zip></value><value id="s1" xsi:type="xsd:string">string</value>', DETAILED))
      .to.deep.equal([]);
  });

  it('rejects text directly under Body, also next to the parts, and accepts whitespace', async function () {
    const emptyParts = readRepro('i24-emptyParts.wsdl');
    expect(await validateEdited(emptyParts, 'Ping', 'request', '<soap:Body/>', '<soap:Body>text only</soap:Body>',
      DETAILED)).to.deep.equal(['The Body must hold no text outside its parts, not "text only"']);
    expect(await validateEdited(emptyParts, 'Ping', 'request', '<soap:Body/>', '<soap:Body>text only</soap:Body>'))
      .to.deep.equal(['The request body didn\'t match the specified schema']);
    expect(await validateEdited(emptyParts, 'Ping', 'request', '<soap:Body/>', '<soap:Body>\n  \t\n</soap:Body>'))
      .to.deep.equal([]);
    expect(await validateEdited(readRepro('i24-rpcMixed.wsdl'), 'Pair', 'request', '</t:A>', '</t:A>stray',
      DETAILED)).to.deep.equal(['The Body must hold no text outside its parts, not "stray"']);
  });
});
