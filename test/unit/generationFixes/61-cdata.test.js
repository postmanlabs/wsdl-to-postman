const expect = require('chai').expect,
  path = require('path'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { XMLParser } = require('../../../lib/XMLParser'),
  { WSDLMerger } = require('../../../lib/utils/WSDLMerger'),
  {
    convertWsdl,
    convertCorpus,
    convertFolder,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getRequestUrl,
    getExamples,
    getBodyContent,
    isWellFormed,
    validateConversion,
    REPROS_DIR
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  FOLDER = path.join(REPROS_DIR, 'i61-folder'),
  // The spec's expected request body for the minimal reproduction.
  PING_ENVELOPE = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body>\n' +
    '    <tns:Ping xmlns:tns="urn:t">string</tns:Ping>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n';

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
 * Merges folder input as mergeAndValidate does
 * @param {Array} data folder input [{fileName, content}]
 * @returns {Promise<string>} the merged definition text
 */
function merge(data) {
  const schemaPack = new SchemaPack({ type: 'folder', data, origin: 'desktop' }, { requestType: 'SOAP' });
  return new WSDLMerger().merge(schemaPack.input, schemaPack.xmlParser);
}

/**
 * Converts a WSDL and returns the parts the tests check
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { status, result, collection, requests }
 */
async function convert(content, requestType) {
  const { status, result } = await convertWsdl(content, { requestType }),
    collection = result ? getCollection(result) : undefined;
  return { status, result, collection, requests: collection ? getRequests(collection) : [] };
}

/**
 * Calls a function while recording what console.error and console.warn print
 * @param {Function} action async function to run
 * @returns {Promise<Array>} the printed messages
 */
async function recordConsole(action) {
  const printed = [],
    { error, warn } = console;
  console.error = (...args) => { printed.push(args.join(' ')); };
  console.warn = (...args) => { printed.push(args.join(' ')); };
  try {
    await action();
  }
  finally {
    console.error = error;
    console.warn = warn;
  }
  return printed;
}

describe('Issue 61: CDATA sections in a definition', function() {
  MODES.forEach((requestType) => {
    it(`converts the repro with '<' and '&' in a definitions documentation CDATA (${requestType})`, async function() {
      const { status, collection, requests } = await convert(readRepro('i61.wsdl'), requestType);
      expect(status.result).to.equal(true);
      expect(getDescription(collection)).to.equal('Ping <raw> & unescaped');
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['Ping']);
      expect(getRequestBody(requests[0])).to.equal(PING_ENVELOPE);
      expect(getExamples(requests[0]).map((example) => { return example.name; })).to.deep.equal(['Ping response']);
    });

    it(`keeps the CDATA text of a portType operation documentation (${requestType})`, async function() {
      const { requests } = await convert(readRepro('i61-operationDoc.wsdl'), requestType);
      expect(requests).to.have.length(1);
      expect(getRequestDescription(requests[0])).to.equal('Sends a <Ping> & waits');
    });

    it(`converts a WSDL 2.0 documentation CDATA (${requestType})`, async function() {
      const { status, collection, requests } = await convert(readRepro('i61-wsdl20.wsdl'), requestType);
      expect(status.result).to.equal(true);
      expect(getDescription(collection)).to.equal('Reservations <b>&</b>');
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['opCheckAvailability']);
    });

    it(`converts the ns-torture fixture (${requestType})`, async function() {
      const { result } = await convertCorpus('ns-torture.wsdl', { requestType }),
        collection = getCollection(result),
        requests = getRequests(collection),
        withoutCdata = getRequests(getCollection((await convertWsdl(readRepro('i12-nsTorture-nocdata.wsdl'),
          { requestType })).result)),
        // HTTP mode samples xsd:decimal at random.
        getBody = (request) => { return getRequestBody(request).replace(/<total>[\d.]+<\/total>/, '<total/>'); };
      expect(getDescription(collection)).to.equal('Orders for Acme <raw> & unescaped');
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['PlaceOrder']);
      expect(requests.map(getBody)).to.deep.equal(withoutCdata.map(getBody));
    });

    it(`keeps a plain-text CDATA and gives an empty CDATA no description (${requestType})`, async function() {
      const plain = await convert(readRepro('i61-plain.wsdl'), requestType),
        empty = await convert(readRepro('i61-empty.wsdl'), requestType);
      expect(getDescription(plain.collection)).to.equal('plain text');
      expect(getDescription(empty.collection)).to.equal(requestType === 'SOAP' ? undefined : '');
      expect(getRequestBody(empty.requests[0])).to.equal(PING_ENVELOPE);
    });

    it(`never entity-decodes CDATA content (${requestType})`, async function() {
      const { collection } = await convert(readRepro('i61-ampEntity.wsdl'), requestType);
      expect(getDescription(collection)).to.equal('a &amp; b');
    });

    it(`converts CDATA sections split around ']]>' (${requestType})`, async function() {
      const { collection, requests } = await convert(readRepro('i61-splitCdataEnd.wsdl'), requestType);
      // CDATA sections are joined with a space (issue 62); their exact spacing is GEN-DOC-TEXT-MANGLED.
      expect(getDescription(collection)).to.equal('x ]] > y');
      expect(getRequestBody(requests[0])).to.equal(PING_ENVELOPE);
    });

    it(`converts CDATA in xs:appinfo, enumeration annotations and binding extensions (${requestType})`,
      async function() {
        const { requests } = await convert(readRepro('i61-schemaCdata.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(requests[0])))
          .to.equal('    <tns:Ping xmlns:tns="urn:t">A&amp;B</tns:Ping>');
      });

    it(`converts folder input with CDATA in imported WSDL and XSD files (${requestType})`, async function() {
      const { status, result } = await convertFolder(readFolder(FOLDER, 'root.wsdl'), { requestType }),
        collection = getCollection(result),
        requests = getRequests(collection);
      expect(status.result).to.equal(true);
      expect(getDescription(collection)).to.equal('Root <root> & docs');
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['Ping']);
      expect(getRequestDescription(requests[0])).to.equal('Sends a <Ping> & waits');
      expect(getRequestUrl(requests[0])).to.equal('{{PBaseUrl}}/ping');
      expect(getBodyContent(getRequestBody(requests[0]))).to.equal(
        '    <tns1:Ping xmlns:tns1="urn:d" xmlns:x="urn:x">\n' +
        '      <tns1:value>string</tns1:value>\n' +
        '      <x:Extra>100</x:Extra>\n' +
        '    </tns1:Ping>');
    });
  });

  it('gives the repro the spec\'s v3 request (SOAP)', async function() {
    const { collection, requests } = await convert(readRepro('i61.wsdl'), 'SOAP');
    expect(collection.name).to.equal('S');
    expect(collection.variables).to.deep.equal([{ key: 'PBaseUrl', value: 'http://example.com' }]);
    expect(requests[0].url).to.equal('{{PBaseUrl}}/ping');
    expect(requests[0].action).to.equal('urn:t#Ping');
    expect(requests[0].settings).to.deep.equal({ soapVersion: '1.1' });
  });

  it('reports no warning for the CDATA repros (SOAP)', async function() {
    for (const fileName of ['i61.wsdl', 'i61-operationDoc.wsdl', 'i61-xsdAnnotation.wsdl', 'i61-schemaCdata.wsdl']) {
      expect((await convert(readRepro(fileName), 'SOAP')).result.warnings).to.deep.equal([]);
    }
  });

  it('gives ns-torture the output of the same file without the CDATA, except the description (SOAP)',
    async function() {
      const withCdata = getCollection((await convertCorpus('ns-torture.wsdl')).result),
        withoutCdata = getCollection((await convertWsdl(readRepro('i12-nsTorture-nocdata.wsdl'))).result);
      expect(withoutCdata.description).to.equal('Orders for Acme');
      expect({ ...withCdata, description: 'Orders for Acme' }).to.deep.equal(withoutCdata);
      expect(getRequests(withCdata)[0].action).to.equal('urn:acme:orders/PlaceOrder');
    });

  it('keeps the CDATA in a well-formed merged definition', async function() {
    const merged = await merge([{ fileName: '/x.wsdl', content: readRepro('i61.wsdl') }]);
    expect(merged).to.include('<![CDATA[<raw> & unescaped]]>');
    expect(isWellFormed(merged)).to.equal(true);
  });

  it('keeps every CDATA of a folder in a well-formed merged definition', async function() {
    const merged = await merge(readFolder(FOLDER, 'root.wsdl'));
    expect(isWellFormed(merged)).to.equal(true);
    ['<![CDATA[<root> & docs]]>', '<![CDATA[Sends a <Ping> & waits]]>', '<![CDATA[a & b <c attr="1>]]>',
      '<![CDATA[x < 10 && x > 0]]>'].forEach((section) => {
      expect(merged).to.include(section);
    });
  });

  it('writes CDATA in schemas and extension elements back as CDATA', async function() {
    const merged = await merge([{ fileName: '/x.wsdl', content: readRepro('i61-schemaCdata.wsdl') }]);
    expect(isWellFormed(merged)).to.equal(true);
    ['<![CDATA[<meta a="1"/> & more]]>', '<![CDATA[A & B <first>]]>', '<![CDATA[<ext> & ext]]>']
      .forEach((section) => {
        expect(merged).to.include(section);
      });
  });

  it('writes CDATA sections split around \']]>\' back as separate sections', async function() {
    const merged = await merge([{ fileName: '/x.wsdl', content: readRepro('i61-splitCdataEnd.wsdl') }]);
    expect(isWellFormed(merged)).to.equal(true);
    expect(merged).to.include('<![CDATA[x ]]]]>');
    expect(merged).to.include('<![CDATA[> y]]>');
  });

  it('keeps a CDATA in xs:annotation out of the schema generation errors', async function() {
    let conversion;
    const printed = await recordConsole(async () => {
      conversion = await convert(readRepro('i61-xsdAnnotation.wsdl'), 'SOAP');
    });
    expect(conversion.status.result).to.equal(true);
    expect(getRequestBody(conversion.requests[0])).to.include('<tns:Ping xmlns:tns="urn:t">string</tns:Ping>');
    expect(printed).to.deep.equal([]);
  });

  it('converts the repro given as a string', async function() {
    const result = await new Promise((resolve, reject) => {
      new SchemaPack({ type: 'string', data: readRepro('i61.wsdl') }, { requestType: 'SOAP' })
        .convert((error, converted) => { return error ? reject(error) : resolve(converted); });
    });
    expect(getCollection(result).description).to.equal('Ping <raw> & unescaped');
  });

  it('still does not expand DTD entities', async function() {
    const start = Date.now(),
      { collection } = await convert(readRepro('i61-billionLaughs.wsdl'), 'SOAP');
    expect(Date.now() - start).to.be.below(1000);
    expect(JSON.stringify(collection).split('lol').length - 1).to.be.below(10);
    expect(collection.description).to.equal('&lol9; <raw> & unescaped');
  });

  it('keeps the message parse of the transaction validator', function() {
    const xmlParser = new XMLParser();
    expect(xmlParser.parseToObject('<a><![CDATA[x]]></a>', false, { isDefinition: false })).to.deep.equal({ a: 'x' });
    expect(xmlParser.parseToObject('<a>007</a>', false, { isDefinition: false })).to.deep.equal({ a: 7 });
  });

  it('parses a definition with its CDATA kept apart and its text as written', function() {
    const xmlParser = new XMLParser();
    expect(xmlParser.parseToObject('<a>t <![CDATA[x & <y>]]></a>', false))
      .to.deep.equal({ a: { '#text': 't', __cdata: 'x & <y>' } });
    expect(xmlParser.parseToObject('<a>007</a>', false)).to.deep.equal({ a: '007' });
    expect(xmlParser.safeParseToObject('<a><![CDATA[x]]></a>')).to.deep.equal({ a: { __cdata: 'x' } });
  });

  ['i61.wsdl', 'i61-operationDoc.wsdl', 'i61-xsdAnnotation.wsdl', 'i61-schemaCdata.wsdl'].forEach((fileName) => {
    it(`generates requests that validate (${fileName})`, async function() {
      const validation = await validateConversion([{ fileName: '/s.wsdl', content: readRepro(fileName) }]);
      expect(validation.missing).to.deep.equal([]);
      validation.endpoints.forEach((endpoint) => {
        expect(endpoint.mismatches).to.deep.equal([]);
        endpoint.responses.forEach((mismatches) => { expect(mismatches).to.deep.equal([]); });
      });
    });
  });

  it('validates folder requests as it does without the CDATA', async function() {
    const data = readFolder(FOLDER, 'root.wsdl'),
      withoutCdata = data.map((file) => {
        return { ...file, content: file.content.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, 'text') };
      });
    // The body of an element from an imported XSD namespace mismatches with or without CDATA (pre-existing).
    expect(await validateConversion(data)).to.deep.equal(await validateConversion(withoutCdata));
  });
});
