const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { XMLParser } = require('../../../lib/XMLParser'),
  { ParticleIndex } = require('../../../lib/utils/ParticleIndex'),
  { decodeAttributeValue } = require('../../../lib/utils/XMLParsedUtils'),
  {
    convertWsdl,
    readRepro,
    buildWsdl,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getBodyContent,
    isWellFormed,
    isNamespaceWellFormed,
    CORPUS_DIR,
    REPROS_DIR
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  I28_REPROS = fs.readdirSync(REPROS_DIR).filter((file) => { return (/^i28(-.*)?\.wsdl$/).test(file); }),
  // The validator does not match requests of HTTP bindings to their operation, before and after this issue.
  NOT_VALIDATED = ['i28-httpBinding.wsdl'],
  // The spec's expected output for the minimal reproduction.
  I28_ENVELOPE = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body>\n' +
    '    <tns:Ping xmlns:tns="urn:t" kind="R&amp;D">\n' +
    '      <tns:dept>R&amp;D</tns:dept>\n' +
    '      <tns:tag>&lt;none&gt;</tns:tag>\n' +
    '    </tns:Ping>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n',
  // The decision's Search target.
  SEARCH_TARGET = '<tns:Search xmlns:tns="urn:ex"><tns:query>string</tns:query><tns:pageSize>25</tns:pageSize>' +
    '<tns:sort>relevance</tns:sort><tns:apiVersion>2.1</tns:apiVersion></tns:Search>';

/**
 * Removes the indentation of generated XML
 * @param {string} xml the XML text
 * @returns {string} the XML on one line
 */
function flatten(xml) {
  return String(xml).replace(/^<\?xml[^>]*\?>\s*/, '').replace(/>\s+</g, '><').trim();
}

/**
 * Converts a repro and returns its only request of a name, with its body and examples
 * @param {string} fileName the repro file name
 * @param {string} name the request name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, request, body, examples }
 */
async function getOperation(fileName, name, requestType) {
  const { result } = await convertWsdl(readRepro(fileName), { requestType }),
    requests = getRequests(getCollection(result)).filter((item) => { return item.name === name; });
  expect(requests, name).to.have.length(1);
  return { result, request: requests[0], body: getRequestBody(requests[0]), examples: getExamples(requests[0]) };
}

/**
 * Returns the Body content of an envelope on one line
 * @param {string} envelope the envelope text
 * @returns {string} the content
 */
function getBody(envelope) {
  return flatten(getBodyContent(envelope));
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests, with their examples, against it
 * @param {string} content the WSDL text
 * @param {Function} edit changes a request before validation (optional)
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

describe('Issue 28: sample values are escaped in generated XML', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('escapes an enumeration with an ampersand or angle brackets in element text and attributes (i28.wsdl)',
        async function () {
          const { body, examples } = await getOperation('i28.wsdl', 'Ping', requestType);
          expect(body).to.equal(I28_ENVELOPE);
          expect(isWellFormed(body)).to.equal(true);
          expect(examples).to.have.length(1);
          expect(examples[0].body).to.equal(I28_ENVELOPE);
        });

      it('escapes pattern samples, soap:header blocks, fault details and header faults (i28-headerFault.wsdl)',
        async function () {
          const { body, examples } = await getOperation('i28-headerFault.wsdl', 'Ping', requestType),
            response = examples.find((example) => { return example.name === 'Ping response'; }),
            fault = examples.find((example) => { return example.name === 'Ping fault - Err'; }),
            headerFault = examples.find((example) => { return example.name === 'Ping header fault - HdrErr'; });
          expect(examples.map((example) => { return example.name; })).to.deep.equal(['Ping response',
            'Ping fault - Err', 'Ping header fault - HdrErr']);
          [body, response.body, fault.body, headerFault.body].forEach((envelope) => {
            expect(isWellFormed(envelope)).to.equal(true);
            expect(isNamespaceWellFormed(envelope)).to.equal(true);
            expect(envelope).to.not.include('&amp;amp;');
          });
          [body, response.body].forEach((envelope) => {
            expect(flatten(envelope)).to.include('<soap:Header><tns:Hdr xmlns:tns="urn:a&amp;b">R&amp;D</tns:Hdr>' +
              '</soap:Header>');
            expect(getBody(envelope)).to.equal('<tns:Ping xmlns:tns="urn:a&amp;b">a&amp;b</tns:Ping>');
          });
          // The HTTP mode writes a wsdl:fault example as the fault element in the Body, as it did before.
          expect(flatten(fault.body)).to.include(requestType === 'SOAP' ?
            '<detail><tns:Err xmlns:tns="urn:a&amp;b">R&amp;D</tns:Err></detail>' :
            '<soap:Body><tns:Err xmlns:tns="urn:a&amp;b">R&amp;D</tns:Err></soap:Body>');
          expect(flatten(headerFault.body)).to.include('<soap:Header><tns:HdrErr xmlns:tns="urn:a&amp;b" ' +
            'note="say &quot;R&amp;D&quot; &lt;now&gt;"><tns:dept>R&amp;D</tns:dept></tns:HdrErr></soap:Header>');
        });

      it('escapes the value of a simple-typed root element (i28-rootEnum.wsdl)', async function () {
        const { body, examples } = await getOperation('i28-rootEnum.wsdl', 'Ping', requestType);
        [body, examples[0].body].forEach((envelope) => {
          expect(envelope).to.include('<tns:Ping xmlns:tns="urn:t">&lt;x&gt;</tns:Ping>');
          expect(isWellFormed(envelope)).to.equal(true);
        });
      });

      it('writes namespace URIs as they are written, without escaping them again (i28-headerFault.wsdl)',
        async function () {
          const { body } = await getOperation('i28-headerFault.wsdl', 'Ping', requestType);
          expect(body).to.include('xmlns:tns="urn:a&amp;b"');
          expect(body).to.not.include('&amp;amp;');
        });

      it('leaves numeric enumeration values unchanged (i28-numericEnum.wsdl)', async function () {
        const { body } = await getOperation('i28-numericEnum.wsdl', 'Ping', requestType);
        expect(getBody(body)).to.equal('<tns:Ping xmlns:tns="urn:t" level="5"><tns:level>5</tns:level></tns:Ping>');
      });

      it('writes every envelope of every issue 28 repro as well-formed, namespace-well-formed XML',
        async function () {
          for (const fileName of I28_REPROS) {
            const { result } = await convertWsdl(readRepro(fileName), { requestType }),
              requests = getRequests(getCollection(result));
            expect(requests, fileName).to.not.be.empty;
            requests.forEach((request) => {
              [getRequestBody(request)].concat(getExamples(request).map((example) => { return example.body; }))
                .filter((envelope) => { return typeof envelope === 'string' && envelope.startsWith('<'); })
                .forEach((envelope) => {
                  expect(isWellFormed(envelope), `${fileName} ${request.name}`).to.equal(true);
                  expect(isNamespaceWellFormed(envelope), `${fileName} ${request.name}`).to.equal(true);
                });
            });
          }
        });
    });
  });

  it('SOAP mode: the issue 28 repros convert without warnings', async function () {
    for (const fileName of I28_REPROS) {
      const { result } = await convertWsdl(readRepro(fileName));
      expect(result.result, fileName).to.equal(true);
      expect(result.warnings, fileName).to.deep.equal([]);
    }
  });
});

describe('Issue 28 decision: fixed and default values are the samples', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('writes the Search target in the request and the response', async function () {
        const { body, examples } = await getOperation('i28-search.wsdl', 'Search', requestType);
        expect(getBody(body)).to.equal(SEARCH_TARGET);
        expect(getBody(examples[0].body)).to.equal(SEARCH_TARGET);
      });

      it('uses fixed and default values of attributes: local, through ref, on the ref site and inherited',
        async function () {
          const { body } = await getOperation('i28-attributes.wsdl', 'Order', requestType);
          expect(getBody(body)).to.equal('<tns:Order xmlns:tns="urn:ex" mode="fast" version="1.0" tns:lang="en" ' +
            'tns:unit="kg" tns:scale="5"><tns:customer origin="web" channel="api"><tns:id>string</tns:id>' +
            '<tns:name>string</tns:name></tns:customer></tns:Order>');
        });

      it('uses the value of a global element reached through ref, and of a message part root', async function () {
        const search = await getOperation('i28-elementRef.wsdl', 'Search', requestType),
          currency = await getOperation('i28-elementRef.wsdl', 'GetCurrency', requestType);
        expect(getBody(search.body)).to.equal('<tns:Search xmlns:tns="urn:ex"><tns:currency>EUR</tns:currency>' +
          '<tns:region>EU</tns:region></tns:Search>');
        expect(getBody(currency.body)).to.equal('<tns:currency xmlns:tns="urn:ex">EUR</tns:currency>');
      });

      it('lets a value written on the ref site win over the global element', async function () {
        const { body } = await getOperation('i28-elementRefSite.wsdl', 'Search', requestType);
        expect(getBody(body)).to.equal('<tns:Search xmlns:tns="urn:ex"><tns:currency>USD</tns:currency>' +
          '<tns:locale>en-GB</tns:locale></tns:Search>');
      });

      it('decodes a value once and escapes it like every other value (i28-entity.wsdl)', async function () {
        const { body } = await getOperation('i28-entity.wsdl', 'Search', requestType);
        expect(getBody(body)).to.equal('<tns:Search xmlns:tns="urn:ex" owner="A&amp;B &lt;team&gt;">' +
          '<tns:dept>R&amp;D</tns:dept><tns:cafe>Café A</tns:cafe><tns:markup>&amp;lt;b&amp;gt;</tns:markup>' +
          '</tns:Search>');
      });

      it('uses the values in the fields of an rpc type= part and of an encoded body (i28-rpc.wsdl)',
        async function () {
          const literal = await getOperation('i28-rpc.wsdl', 'QuoteLiteral', requestType),
            encoded = await getOperation('i28-rpc.wsdl', 'QuoteEncoded', requestType);
          expect(getBody(literal.body)).to.include('<request><symbol>string</symbol><currency>EUR</currency>' +
            '<market>R&amp;D</market></request>');
          expect(getBody(encoded.body)).to.include('<request xsi:type="tns:QuoteRequest">' +
            '<symbol xsi:type="xsd:string">string</symbol><currency xsi:type="xsd:string">EUR</currency>' +
            '<market xsi:type="xsd:string">R&amp;D</market></request>');
          if (requestType === 'SOAP') {
            // The recorded rule for int-like parts in envelopes still applies to a part without a value.
            expect(getBody(literal.body)).to.include('<count>100</count>');
          }
        });

      it('writes the value in every copy of a repeated element (i28-repeated.wsdl)', async function () {
        const { body } = await getOperation('i28-repeated.wsdl', 'Search', requestType),
          filter = '<tns:filter op="eq"><tns:value>R&amp;D</tns:value></tns:filter>';
        expect(getBody(body)).to.equal('<tns:Search xmlns:tns="urn:ex"><tns:tag>new</tns:tag><tns:tag>new</tns:tag>' +
          '<tns:score>7</tns:score><tns:score>7</tns:score><tns:score>7</tns:score>' + filter + filter +
          '</tns:Search>');
      });

      it('prefers the value over a pattern and over the type sample', async function () {
        const content = buildWsdl('<xsd:element name="Root"><xsd:complexType><xsd:sequence>' +
            '<xsd:element name="code" default="ZZ-9"><xsd:simpleType><xsd:restriction base="xsd:string">' +
            '<xsd:pattern value="[A-Z]{2}-[0-9]"/></xsd:restriction></xsd:simpleType></xsd:element>' +
            '<xsd:element name="when" type="xsd:date" fixed="2020-02-29"/>' +
            '<xsd:element name="flag" type="xsd:boolean" default="false"/>' +
            '</xsd:sequence></xsd:complexType></xsd:element>'),
          { result } = await convertWsdl(content, { requestType });
        expect(getBody(getRequestBody(getRequests(getCollection(result))[0]))).to.equal(
          '<tns:Root xmlns:tns="urn:ex"><tns:code>ZZ-9</tns:code><tns:when>2020-02-29</tns:when>' +
          '<tns:flag>false</tns:flag></tns:Root>');
      });

      it('uses the values in HTTP-binding URLs and forms without escaping them, and in their XML body',
        async function () {
          const content = readRepro('i28-httpBinding.wsdl'),
            // The GET binding sent as a form instead; a form body is no XML, which the corpus-wide tests expect.
            formContent = content.replace('<http:binding verb="GET"/>', '<http:binding verb="POST"/>')
              .replace('<http:urlEncoded/>', '<mime:content type="application/x-www-form-urlencoded"/>'),
            requests = getRequests(getCollection((await convertWsdl(content, { requestType })).result)),
            formRequests = getRequests(getCollection((await convertWsdl(formContent, { requestType })).result)),
            getUrl = (request) => { return request.$kind ? request.url : request.request.url; },
            urls = requests.map(getUrl).filter((url) => {
              return typeof url === 'string' ? url.includes('?') : url.query.length > 0;
            }),
            form = formRequests.map((request) => { return request.$kind ? request.body : request.request.body; })
              .find((body) => { return body && (body.type === 'urlencoded' || body.mode === 'urlencoded'); }),
            xmlBody = requests.map(getRequestBody).find((body) => { return typeof body === 'string'; });
          expect(requests).to.have.length(2);
          expect(formRequests).to.have.length(2);
          expect(urls).to.have.length(1);
          // '&' in a URL value is not percent-encoded, so the v2.1 query splits it (a known issue outside this one).
          expect(urls[0]).to.deep.equal(requestType === 'SOAP' ?
            '{{FindGetPortBaseUrl}}/find/Find?dept=R&D&pageSize=25' :
            { path: ['find', 'Find'], host: ['{{FindGetPortBaseUrl}}'], variable: [],
              query: [{ key: 'dept', value: 'R' }, { key: 'D', value: null }, { key: 'pageSize', value: '25' }] });
          expect((form.content || form.urlencoded).map(({ key, value }) => { return { key, value }; })).to.deep.equal(
            [{ key: 'dept', value: 'R&D' }, { key: 'pageSize', value: '25' }]);
          expect(getBody(xmlBody)).to.equal('<tns:Find xmlns:tns="urn:ex"><tns:dept>R&amp;D</tns:dept>' +
            '<tns:pageSize>25</tns:pageSize></tns:Find>');
        });

      it('writes whitespace characters of values as character references (i28-whitespace.wsdl)', async function () {
        const { body } = await getOperation('i28-whitespace.wsdl', 'Root', requestType);
        expect(getBody(body)).to.equal('<tns:Root xmlns:tns="urn:ex" a="a&#10;b" t="a&#9;b"><tns:e>x&#13;y</tns:e>' +
          '</tns:Root>');
      });

      it('takes the value of the attribute declaration of the same name and namespace (i28-attributeCollision.wsdl)',
        async function () {
          const { body } = await getOperation('i28-attributeCollision.wsdl', 'Root', requestType);
          expect(getBody(body)).to.equal('<tns:Root xmlns:tns="urn:ex" lang="local-en" tns:lang="global-en">' +
            '<tns:code>local-code</tns:code><tns:code>global-code</tns:code><tns:code2>rep</tns:code2>' +
            '<tns:code2>rep</tns:code2></tns:Root>');
        });
    });
  });

  it('changes the corpus samples whose schemas declare default and fixed', async function () {
    const features = await convertWsdl(fs.readFileSync(path.join(CORPUS_DIR, 'xsd-features.wsdl'), 'utf8')),
      styles = await convertWsdl(fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8')),
      featureBodies = getRequests(getCollection(features.result)).map(getRequestBody).join('\n'),
      styleBodies = getRequests(getCollection(styles.result)).map(getRequestBody).join('\n');
    expect(featureBodies).to.include('<f:mode>fast</f:mode>');
    expect(featureBodies).to.include('<f:version>1.0</f:version>');
    expect(styleBodies).to.include('<tns:version>2</tns:version>');
  });
});

describe('Issue 28: generated bodies validate against their WSDL', function () {
  I28_REPROS.filter((fileName) => { return !NOT_VALIDATED.includes(fileName); })
    .concat(['xsd-features.wsdl', 'envelope-styles.wsdl']).forEach((fileName) => {
      it(`matches every generated request and example of ${fileName} without a mismatch`, async function () {
        const content = fileName.startsWith('i28') ? readRepro(fileName) :
            fs.readFileSync(path.join(CORPUS_DIR, fileName), 'utf8'),
          { items, result } = await validateGenerated(content),
          // Issue 25's validation test checks envelope-styles' PlaceOrder; its other operations are out of scope.
          checked = fileName === 'envelope-styles.wsdl' ?
            items.filter((item) => { return item.name === 'PlaceOrder'; }) :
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

  it('matches rpc bodies whose soap:body namespace holds a reference', async function () {
    const content = readRepro('i28-rpc.wsdl').replace(/namespace="urn:ex"/g, 'namespace="urn:r&amp;s"'),
      { items, result } = await validateGenerated(content);
    expect(items).to.have.length(2);
    items.forEach((item) => {
      const endpoint = result.requests[item.id].endpoints[0];
      expect(endpoint.mismatches, item.name).to.deep.equal([]);
      Object.values(endpoint.responses).forEach((response) => {
        expect(response.mismatches, item.name).to.deep.equal([]);
      });
    });
  });

  it('reports a value other than the fixed one', async function () {
    const edit = (item) => {
        const raw = item.request.body.raw.replace('<tns:apiVersion>2.1<', '<tns:apiVersion>2.2<');
        return { ...item, request: { ...item.request, body: { ...item.request.body, raw } } };
      },
      { items, result } = await validateGenerated(readRepro('i28-search.wsdl'), edit),
      mismatches = result.requests[items[0].id].endpoints[0].mismatches;
    expect(mismatches.map((mismatch) => { return mismatch.reason; })).to.deep.equal([
      'Element \'apiVersion\': The actual value \'2.2\' does not match the fixed value constraint \'2.1\'.\n'
    ]);
  });

  it('reports a fixed attribute value that is changed', async function () {
    const edit = (item) => {
        const raw = item.request.body.raw.replace('channel="api"', 'channel="web"');
        return { ...item, request: { ...item.request, body: { ...item.request.body, raw } } };
      },
      { items, result } = await validateGenerated(readRepro('i28-attributes.wsdl'), edit),
      mismatches = result.requests[items[0].id].endpoints[0].mismatches;
    expect(mismatches.map((mismatch) => { return mismatch.reason; })).to.deep.equal([
      'Element \'customer\', attribute \'channel\': The value \'web\' does not match the fixed value constraint ' +
        '\'api\'.\n'
    ]);
  });

  it('still reports a part in another namespace when the namespaces hold references', async function () {
    const edit = (item) => {
        const raw = item.request.body.raw.replace('<tns:Ping xmlns:tns="urn:a&amp;b">',
          '<tns:Ping xmlns:tns="urn:a&amp;c">');
        return { ...item, request: { ...item.request, body: { ...item.request.body, raw } } };
      },
      { items, result } = await validateGenerated(readRepro('i28-headerFault.wsdl'), edit),
      mismatches = result.requests[items[0].id].endpoints[0].mismatches;
    expect(mismatches.map((mismatch) => { return mismatch.reason; })).to.deep.equal([
      'The element Ping must be in namespace "urn:a&amp;b", not in "urn:a&#38;c"'
    ]);
  });
});

describe('Issue 28: reading value constraints and attribute declarations', function () {
  const schemaText = '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:ex" ' +
      'targetNamespace="urn:ex">' +
      '<xs:attribute name="lang" type="xs:string" fixed="en"/>' +
      '<xs:attributeGroup name="Paging"><xs:attribute name="page" type="xs:int" default="1"/>' +
      '<xs:attributeGroup ref="tns:Paging"/></xs:attributeGroup>' +
      '<xs:complexType name="Amount"><xs:simpleContent><xs:extension base="xs:decimal">' +
      '<xs:attribute name="currency" type="xs:string" default="EUR"/></xs:extension></xs:simpleContent>' +
      '</xs:complexType>' +
      '<xs:complexType name="Price"><xs:simpleContent><xs:restriction base="tns:Amount">' +
      '<xs:attribute name="currency" type="xs:string" default="USD"/></xs:restriction></xs:simpleContent>' +
      '</xs:complexType>' +
      '<xs:complexType name="Page"><xs:sequence/><xs:attributeGroup ref="tns:Paging"/>' +
      '<xs:attribute ref="tns:lang" default="de"/><xs:attribute ref="tns:lang"/></xs:complexType>' +
      '</xs:schema>',
    xmlParser = new XMLParser(),
    schemaTag = xmlParser.parseToObject(schemaText)['xs:schema'],
    index = new ParticleIndex('@_', []);
  index.addSchema(schemaTag, 'xs:', 'urn:ex');

  /**
   * Returns the value constraint of each attribute declaration of a complex type
   * @param {string} name the type local name
   * @returns {Array} [name, value] per declaration
   */
  function getAttributeValues(name) {
    return index.getComplexTypeAttributes('urn:ex', name).map((declaration) => {
      return [declaration.name, index.getValueConstraint(declaration.node,
        { node: declaration.node, parent: declaration.scope }, declaration.schema, 'attribute')];
    });
  }

  it('follows attribute groups, cutting a group that refers to itself', function () {
    expect(getAttributeValues('Page')).to.deep.equal([['lang', 'de'], ['lang', 'en'], ['page', '1']]);
  });

  it('reads the attributes of a simpleContent derivation before those of its base', function () {
    expect(getAttributeValues('Amount')).to.deep.equal([['currency', 'EUR']]);
    expect(getAttributeValues('Price')).to.deep.equal([['currency', 'USD'], ['currency', 'EUR']]);
  });

  it('decodes every reference in one pass and normalizes whitespace characters', function () {
    expect(decodeAttributeValue('R&amp;D &lt;x&gt; &quot;q&quot; &apos;a&apos;')).to.equal('R&D <x> "q" \'a\'');
    expect(decodeAttributeValue('&amp;lt; Caf&#233; &#x41;')).to.equal('&lt; Café A');
    expect(decodeAttributeValue('a\tb\nc&#10;d')).to.equal('a b c\nd');
    expect(decodeAttributeValue('a\r\nb\rc')).to.equal('a b c');
    expect(decodeAttributeValue('&lol9;')).to.equal('&lol9;');
  });
});
