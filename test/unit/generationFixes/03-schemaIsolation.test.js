const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { XSDToJsonSchemaParser } = require('../../../lib/XSDToJsonSchemaParser'),
  { Log } = require('../../../lib/WSDLObject'),
  { Xsd2JsonSchema, XsdFile } = require('../../../assets/xsd2jsonschemafaker'),
  {
    CORPUS_DIR,
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllBodies
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  NOT_FOUND = 'could not be found',
  ENVELOPE_STYLES_SKIPPED = {
    code: 'XSD_COMPONENT_SKIPPED',
    message: 'A namespace has not been defined for [soapenc:Array]',
    schemaIndex: 1,
    targetNamespace: 'urn:acme:enc',
    component: 'complexType ArrayOfString'
  },
  SCHEMA_A = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:a">' +
    '<xsd:element name="A" type="xsd:string"/></xsd:schema>';

/**
 * Returns the request of a collection with the given name and SOAP envelope prefix
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @param {string} envelopePrefix the SOAP envelope prefix the body must use, e.g. 'soap12'
 * @returns {object} the request
 */
function getRequest(result, name, envelopePrefix = 'soap') {
  return getRequests(getCollection(result)).find((request) => {
    const body = getRequestBody(request);
    return request.name === name && typeof body === 'string' && body.includes(`<${envelopePrefix}:Envelope`);
  });
}

/**
 * Returns the content of the soap:Body element of an envelope
 * @param {string} envelope the envelope text
 * @returns {string} the Body content
 */
function getBodyContent(envelope) {
  return envelope.slice(envelope.indexOf('<soap:Body>'), envelope.indexOf('</soap:Body>'));
}

/**
 * Returns the warnings with an XSD_* code
 * @param {object} result the conversion result
 * @returns {Array} the warnings
 */
function getSchemaWarnings(result) {
  return result.warnings.filter((warning) => { return warning.code.startsWith('XSD_'); });
}

/**
 * Converts a WSDL while recording every console.error call
 * @param {string} content the WSDL text
 * @param {object} options conversion options
 * @returns {Promise<object>} { result, consoleErrors }
 */
async function convertRecordingConsoleErrors(content, options) {
  const consoleError = console.error,
    consoleErrors = [];
  console.error = (...args) => { consoleErrors.push(args); };
  try {
    const { result } = await convertWsdl(content, options);
    return { result, consoleErrors };
  }
  finally {
    console.error = consoleError;
  }
}

/**
 * Returns the time one conversion takes, in milliseconds
 * @param {string} content the WSDL text
 * @returns {Promise<number>} the duration
 */
async function timeConversion(content) {
  const start = process.hrtime.bigint();
  await convertWsdl(content);
  return Number(process.hrtime.bigint() - start) / 1e6;
}

/**
 * Returns the median of a list of numbers
 * @param {Array} values the numbers
 * @returns {number} the median
 */
function median(values) {
  const sorted = values.slice().sort((a, b) => { return a - b; });
  return sorted[Math.floor(sorted.length / 2)];
}

describe('Issue 3: a schema component that cannot be converted takes nothing else with it', function() {
  MODES.forEach((requestType) => {
    it(`keeps every element beside an unused bad complexType (i3, ${requestType})`, async function() {
      const { result, consoleErrors } = await convertRecordingConsoleErrors(readRepro('i3.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'Lookup'))).to.include(
        '<tns:OrderId xmlns:tns="urn:ex">string</tns:OrderId>');
      expect(consoleErrors).to.deep.equal([]);
    });

    it(`puts the placeholder only where the left-out component is used (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i3-used-component.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'PlaceOrder'))).to.match(new RegExp('<tns:Order xmlns:tns="urn:ex">' +
        '\\s*<tns:id>string</tns:id>\\s*<tns:names>The element or type could not be found tns:ArrayOfString' +
        '</tns:names>\\s*<tns:note>string</tns:note>\\s*</tns:Order>'));
    });

    it(`keeps every element beside a dangling forward reference (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i3-dangling-self-reference.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'PlaceOrder'))).to.include(
        '<tns:Order xmlns:tns="urn:ex">string</tns:Order>');
      expect(getRequestBody(getRequest(result, 'Ping'))).to.include('<tns:Ping xmlns:tns="urn:ex">string</tns:Ping>');
    });

    it(`keeps every element beside an element reference cycle (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i3-element-reference-cycle.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'PlaceOrder'))).to.include(
        '<tns:Order xmlns:tns="urn:ex">string</tns:Order>');
      expect(getRequestBody(getRequest(result, 'Ping'))).to.include('<tns:Ping xmlns:tns="urn:ex">string</tns:Ping>');
    });

    it(`keeps the element beside 40 bad complexTypes (${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i3-perf-40-bad.wsdl'), { requestType });
      expect(getRequestBody(getRequest(result, 'Lookup'))).to.include(
        '<tns:OrderId xmlns:tns="urn:ex">string</tns:OrderId>');
    });

    it(`keeps the diagnostics out of every description (i3, ${requestType})`, async function() {
      const { result } = await convertWsdl(readRepro('i3.wsdl'), { requestType });
      expect(JSON.stringify(getCollection(result))).to.not.include('nope:Array');
    });

    it(`generates every operation of envelope-styles that does not use ArrayOfString (${requestType})`,
      async function() {
        const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
          bodies = getAllBodies(getCollection(result)),
          placeOrder = getBodyContent(getRequestBody(getRequest(result, 'PlaceOrder'))),
          lookup = getBodyContent(getRequestBody(getRequest(result, 'Lookup'))),
          quote = getBodyContent(getRequestBody(getRequest(result, 'Quote'))),
          legacyQuote = getBodyContent(getRequestBody(getRequest(result, 'LegacyQuote'))),
          notify = getBodyContent(getRequestBody(getRequest(result, 'Notify')));
        bodies.forEach((body) => {
          expect(body).to.not.match(/<\w+Request\/>/);
        });
        expect(placeOrder).to.match(
          /<tns:PlaceOrder xmlns:tns="urn:acme:orders">\s*<tns:customerId>string<\/tns:customerId>/);
        expect(placeOrder).to.include('<tns:priority>low</tns:priority>');
        expect(placeOrder).to.match(/<tns:item currency="string" gift="true">\s*<tns:sku>string<\/tns:sku>/);
        expect(placeOrder).to.match(/<tns:shape>\s*<tns:label>string<\/tns:label>/);
        // The auth part is bound to soap:header, so it is in the Header only (issue 24).
        expect(placeOrder).to.not.include('AuthHeader');
        expect(getRequestBody(getRequest(result, 'PlaceOrder'))).to.match(
          /<tns:AuthHeader xmlns:tns="urn:acme:orders">\s*<tns:username>string<\/tns:username>/);
        expect(lookup).to.include('<tns:OrderId xmlns:tns="urn:acme:orders">string</tns:OrderId>');
        expect(lookup).to.include('<tns:Options xmlns:tns="urn:acme:orders"/>');
        expect(quote).to.match(/<tns:street>string<\/tns:street>\s*<tns:city>string<\/tns:city>/);
        expect(quote).to.match(/<count>\d+<\/count>/);
        expect(legacyQuote).to.include('<flag xsi:type="xsd:boolean">true</flag>');
        expect(notify).to.include('<tns:OrderId xmlns:tns="urn:acme:orders">string</tns:OrderId>');
        [placeOrder, lookup, quote, notify].forEach((body) => {
          expect(body).to.not.include(NOT_FOUND);
        });
        expect(getExamples(getRequest(result, 'PlaceOrder'))[0].body).to.include(
          '<tns:PlaceOrderResponse xmlns:tns="urn:acme:orders">string</tns:PlaceOrderResponse>');
      });

    it(`generates hello_world_fault's request, response and fault (${requestType})`, async function() {
      const { result } = await convertCorpus('hello_world_fault.wsdl', { requestType }),
        request = getRequest(result, 'testDocLitFault'),
        examples = getExamples(request);
      expect(getRequestBody(request)).to.include(
        '<BareDocument xmlns="http://apache.org/intfault/types">string</BareDocument>');
      expect(examples[0].body).to.match(new RegExp('<BareDocumentResponse xmlns="http://apache.org/intfault/types" ' +
        'id="100">\\s*<company>string</company>'));
      getAllBodies(getCollection(result)).forEach((body) => {
        expect(body).to.not.include(NOT_FOUND);
      });
      if (requestType === 'SOAP') {
        // Issue 11 resolves type="int" to xsd:int, which turns the sample into 100.
        expect(examples[1].body).to.match(/<detail>\s*<int xmlns="http:\/\/apache.org\/intfault\/types">\d+<\/int>/);
      }
    });
  });
});

describe('Issue 3: what was left out is reported in result.warnings', function() {
  it('reports the unused bad complexType (i3)', async function() {
    const { result } = await convertWsdl(readRepro('i3.wsdl'));
    expect(result.warnings).to.deep.equal([{
      code: 'XSD_COMPONENT_SKIPPED',
      message: 'A namespace has not been defined for [nope:Array]',
      schemaIndex: 0,
      targetNamespace: 'urn:ex',
      component: 'complexType ArrayOfString'
    }]);
  });

  it('reports the left-out component and the placeholder that stands for it', async function() {
    const { result } = await convertWsdl(readRepro('i3-used-component.wsdl'));
    expect(result.warnings).to.deep.equal([
      {
        code: 'XSD_COMPONENT_SKIPPED',
        message: 'A namespace has not been defined for [nope:Array]',
        schemaIndex: 0,
        targetNamespace: 'urn:ex',
        component: 'complexType ArrayOfString'
      },
      {
        code: 'ELEMENT_NOT_FOUND',
        message: 'The element names in the input of operation PlaceOrder could not be resolved from the schema ' +
          '(tns:ArrayOfString), so the generated XML contains a placeholder.',
        operation: 'PlaceOrder',
        binding: 'B',
        part: 'input',
        element: 'names'
      }
    ]);
  });

  it('reports the dangling forward reference', async function() {
    const { result } = await convertWsdl(readRepro('i3-dangling-self-reference.wsdl'));
    // The bundle overflows its stack on the self-named reference; that message changes once it detects the cycle.
    expect(result.warnings).to.deep.equal([{
      code: 'XSD_UNRESOLVED_REFERENCE',
      message: 'Maximum call stack size exceeded',
      type: 'tns:Code',
      namespace: 'urn:ex'
    }]);
  });

  it('reports an element reference cycle once', async function() {
    const { result } = await convertWsdl(readRepro('i3-element-reference-cycle.wsdl'));
    expect(result.warnings).to.deep.equal([{
      code: 'XSD_UNRESOLVED_REFERENCE',
      message: 'Maximum call stack size exceeded',
      type: 'tns:B',
      namespace: 'urn:ex'
    }]);
  });

  it('reports each of 40 bad complexTypes', async function() {
    const { result } = await convertWsdl(readRepro('i3-perf-40-bad.wsdl')),
      skipped = result.warnings.filter((warning) => { return warning.code === 'XSD_COMPONENT_SKIPPED'; }),
      expected = Array.from({ length: 40 }, (value, index) => {
        return {
          code: 'XSD_COMPONENT_SKIPPED',
          message: 'A namespace has not been defined for [undeclared:Array]',
          schemaIndex: 0,
          targetNamespace: 'urn:ex',
          component: `complexType Bad${index}`
        };
      });
    expect(skipped).to.deep.equal(expected);
    expect(result.warnings).to.have.length(skipped.length);
  });

  it('reports the envelope-styles component once, although 2 bindings and 5 ports use the schema', async function() {
    // Issue 12 declares the nested soapenc prefix on <schema>, so the component only fails when it is undeclared;
    // issue 13 rewrites a restriction of Array that names its member type, so it must not name one.
    const content = fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8')
        .replace(' xmlns:soapenc="http://schemas.xmlsoap.org/soap/encoding/"', '')
        .replace(' wsdl:arrayType="xsd:string[]"', ''),
      { result } = await convertWsdl(content);
    expect(getSchemaWarnings(result)).to.deep.equal([ENVELOPE_STYLES_SKIPPED]);
  });

  it('reports the hello_world_fault reference that cannot be resolved', async function() {
    // Issue 11 resolves type="int" to xsd:int, so only a non-built-in name still refers to its own element.
    const content = fs.readFileSync(path.join(CORPUS_DIR, 'hello_world_fault.wsdl'), 'utf8')
        .replace('<element name="int" nillable="true" type="int"/>',
          '<element name="Code" nillable="true" type="Code"/>')
        .replace('element="x1:int"', 'element="x1:Code"'),
      { result } = await convertWsdl(content);
    expect(getSchemaWarnings(result)).to.deep.equal([{
      code: 'XSD_UNRESOLVED_REFERENCE',
      message: 'Maximum call stack size exceeded',
      type: 'Code',
      namespace: 'http://apache.org/intfault/types'
    }]);
    expect((await convertCorpus('hello_world_fault.wsdl')).result.warnings).to.deep.equal([]);
  });
});

describe('Issue 3: retries stay bounded', function() {
  it('converts 40 bad components in under 3 times the time of the WSDL without them', async function() {
    const bad = readRepro('i3-perf-40-bad.wsdl'),
      clean = bad.replace(/<xsd:complexType name="Bad\d+">.*?<\/xsd:complexType>\n/g, ''),
      badTimes = [],
      cleanTimes = [];
    expect((await convertWsdl(clean)).result.warnings).to.deep.equal([]);
    await convertWsdl(bad);
    for (let run = 0; run < 5; run++) {
      cleanTimes.push(await timeConversion(clean));
      badTimes.push(await timeConversion(bad));
    }
    expect(median(badTimes)).to.be.below(3 * median(cleanTimes));
  }).timeout(60000);
});

describe('Issue 3: XSDToJsonSchemaParser.parseAllSchemas', function() {
  const schemaWithTypes = (names) => {
    return '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:t">' +
      names.map((name) => { return `<xsd:complexType name="${name}"/>`; }).join('') + '</xsd:schema>';
  };

  it('leaves out a component when the caller keeps no log', function() {
    const schema = readRepro('i3.wsdl').match(/<xsd:schema[\s\S]*<\/xsd:schema>/)[0]
      .replace('<xsd:schema', '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"');
    // A log of the old shape, with errors only, cannot take warnings either.
    [undefined, { errors: '' }].forEach((log) => {
      const jsonSchemas = new XSDToJsonSchemaParser().parseAllSchemas([schema], log);
      expect(Object.keys(jsonSchemas[0].definitions)).to.deep.equal(['OrderId']);
    });
  });

  it('leaves out a schema that cannot be read, and keeps the others', function() {
    const log = new Log(),
      jsonSchemas = new XSDToJsonSchemaParser().parseAllSchemas([SCHEMA_A, 'not a schema'], log);
    expect(Object.keys(jsonSchemas[0].definitions)).to.deep.equal(['A']);
    expect(jsonSchemas[1]).to.deep.equal({ definitions: {} });
    expect(log.warnings).to.have.length(1);
    expect(log.warnings[0]).to.include({ code: 'XSD_SCHEMA_SKIPPED', schemaIndex: 1 });
  });

  it('leaves out the schema when removing the failing component does not help', function() {
    const parser = new XSDToJsonSchemaParser(),
      log = new Log(),
      xsd = new XsdFile({ uri: 'schema_0.xsd', xml: schemaWithTypes(['Bad']) }),
      component = xsd.schemaElement.firstChild,
      tryParseAllSchemas = parser.tryParseAllSchemas.bind(parser);
    let calls = 0;
    parser.tryParseAllSchemas = (schemas) => {
      calls++;
      return calls <= 2 ? { error: new Error('boom'), failure: { schemaIndex: 0, component }, loadedSchemas: {} } :
        tryParseAllSchemas(schemas);
    };
    expect(parser.parseAllSchemas([SCHEMA_A], log)).to.deep.equal([{ definitions: {} }]);
    expect(log.warnings).to.deep.equal([
      { code: 'XSD_COMPONENT_SKIPPED', message: 'boom', schemaIndex: 0, targetNamespace: 'urn:t',
        component: 'complexType Bad' },
      { code: 'XSD_SCHEMA_SKIPPED', message: 'boom', schemaIndex: 0 }
    ]);
  });

  it('reports a failure no schema causes on its own and returns no schemas', function() {
    const parser = new XSDToJsonSchemaParser(),
      log = new Log();
    parser.tryParseAllSchemas = (schemas) => {
      return schemas.filter((schema) => { return schema !== undefined; }).length > 1 ?
        { error: new Error('together'), loadedSchemas: {} } :
        { jsonSchemas: [], unresolved: [] };
    };
    expect(parser.parseAllSchemas([SCHEMA_A, SCHEMA_A], log)).to.deep.equal([]);
    expect(log.warnings).to.deep.equal([{ code: 'XSD_CONVERSION_FAILED', message: 'together' }]);
  });

  it('starts every retry from the namespace declarations on <schema>', function() {
    const log = new Log(),
      shared = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:shared">' +
        '<xsd:complexType name="Customer"><xsd:sequence><xsd:element name="name" type="xsd:string"/>' +
        '</xsd:sequence></xsd:complexType></xsd:schema>',
      // The converter applies the nested xmlns:tns to the rest of the file, so a retry must not inherit it.
      orders = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:ex" ' +
        'targetNamespace="urn:ex"><xsd:import namespace="urn:shared"/>' +
        '<xsd:simpleType name="Money"><xsd:restriction base="xsd:decimal"/></xsd:simpleType>' +
        '<xsd:element name="Price" type="tns:Money"/>' +
        '<xsd:element name="Holder"><xsd:complexType><xsd:sequence>' +
        '<xsd:element name="customer" type="tns:Customer" xmlns:tns="urn:shared"/>' +
        '</xsd:sequence></xsd:complexType></xsd:element>' +
        '<xsd:complexType name="ArrayOfString"><xsd:complexContent><xsd:restriction base="nope:Array"/>' +
        '</xsd:complexContent></xsd:complexType></xsd:schema>',
      jsonSchemas = new XSDToJsonSchemaParser().parseAllSchemas([shared, orders], log);
    expect(jsonSchemas[1].definitions.Price).to.deep.equal({ $ref: '#/definitions/Money' });
    expect(jsonSchemas[1].definitions.Holder.properties.customer).to.deep.equal({
      $ref: 'schema_0.json#/definitions/Customer' });
    expect(log.warnings).to.deep.equal([{
      code: 'XSD_COMPONENT_SKIPPED',
      message: 'A namespace has not been defined for [nope:Array]',
      schemaIndex: 1,
      targetNamespace: 'urn:ex',
      component: 'complexType ArrayOfString'
    }]);
  });

  it('stops retrying after one attempt per markup tag and schema', function() {
    const parser = new XSDToJsonSchemaParser(),
      log = new Log(),
      xsd = new XsdFile({ uri: 'schema_0.xsd', xml: schemaWithTypes(['T0', 'T1', 'T2', 'T3']) });
    parser.tryParseAllSchemas = () => {
      return { error: new Error('again'), failure: { schemaIndex: 0, component: xsd.schemaElement.firstChild },
        loadedSchemas: {} };
    };
    // '<a/>' has one tag, so the bound is 1 + 1 schema + 1 attempts.
    expect(parser.parseAllSchemas(['<a/>'], log)).to.deep.equal([]);
    expect(log.warnings.map((warning) => { return warning.component || warning.code; })).to.deep.equal([
      'complexType T0', 'complexType T1', 'complexType T2', 'XSD_CONVERSION_FAILED']);
  });
});

describe('Issue 3: local patch of NamespaceManager.resolveForwardReferences (assets/PATCHES.md)', function() {
  it('leaves a dangling forward reference unresolved instead of failing every schema', function() {
    const xs2js = new Xsd2JsonSchema(),
      schema = readRepro('i3-dangling-self-reference.wsdl').match(/<xsd:schema[\s\S]*<\/xsd:schema>/)[0]
        .replace('<xsd:schema', '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:ex"'),
      converted = xs2js.processAllSchemas({ schemas: { 'schema_0.xsd': schema } });
    expect(Object.keys(converted['schema_0.xsd'].getJsonSchema().definitions)).to.deep.equal(['Order', 'Code', 'Ping']);
    expect(xs2js.namespaceManager.unresolvedForwardReferences.map((reference) => {
      return { fullTypeName: reference.fullTypeName, namespace: reference.namespace, filename: reference.filename };
    })).to.deep.equal([{ fullTypeName: 'tns:Code', namespace: 'urn:ex', filename: 'schema_0.xsd' }]);
  });
});
