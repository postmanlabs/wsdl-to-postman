const expect = require('chai').expect,
  { DOMParser } = require('@xmldom/xmldom'),
  { SchemaBuilderXSD } = require('../../../lib/utils/SchemaBuilderXSD'),
  { XSDToJsonSchemaParser } = require('../../../lib/XSDToJsonSchemaParser'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllBodies,
    getBodyContent,
    isNamespaceWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  XSD = 'http://www.w3.org/2001/XMLSchema',
  INTFAULT = 'http://apache.org/intfault/types',
  NUMBER = /^-?\d+(\.\d+)?$/,
  INTEGER = /^-?\d+$/,
  REPROS = ['i11.wsdl', 'i11-unprefixedOwnType.wsdl', 'i11-rootXsdPrefix.wsdl', 'i11-xsdDefaultAndPrefix.wsdl',
    'i11-dataSet.wsdl'];

/**
 * Converts a WSDL while recording every console.error call and the schema strings handed to xsd2jsonschema
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, envelopes, consoleErrors, schemaStrings }, envelopes by operation name
 */
async function convertRecording(content, requestType) {
  const consoleError = console.error,
    parseAllSchemas = XSDToJsonSchemaParser.prototype.parseAllSchemas,
    consoleErrors = [],
    schemaStrings = [],
    envelopes = {};
  console.error = (...args) => { consoleErrors.push(args); };
  XSDToJsonSchemaParser.prototype.parseAllSchemas = function (strings, log) {
    schemaStrings.push(...strings);
    return parseAllSchemas.call(this, strings, log);
  };
  try {
    const { result } = await convertWsdl(content, { requestType });
    getRequests(getCollection(result)).forEach((request) => {
      envelopes[request.name] = getRequestBody(request);
    });
    return { result, envelopes, consoleErrors, schemaStrings };
  }
  finally {
    console.error = consoleError;
    XSDToJsonSchemaParser.prototype.parseAllSchemas = parseAllSchemas;
  }
}

/**
 * Returns the text of the elements of a local name, whatever their namespace
 * @param {string} xml the document
 * @param {string} localName the local name
 * @returns {Array} the texts, trimmed
 */
function getTexts(xml, localName) {
  return Array.from(new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagName('*'))
    .filter((element) => { return element.localName === localName; })
    .map((element) => { return element.textContent.trim(); });
}

/**
 * Checks the samples of elements: the given value in SOAP mode, a value matching the pattern in HTTP mode, where
 * numbers are random
 * @param {string} xml the document
 * @param {string} localName the local name of the elements
 * @param {string} requestType SOAP or HTTP
 * @param {string} value the SOAP mode sample
 * @param {RegExp} pattern the HTTP mode sample
 * @returns {undefined} nothing
 */
function expectSamples(xml, localName, requestType, value, pattern) {
  const texts = getTexts(xml, localName);
  expect(texts, localName).to.not.be.empty;
  texts.forEach((text) => {
    requestType === 'SOAP' ? expect(text, localName).to.equal(value) : expect(text, localName).to.match(pattern);
  });
}

describe('Issue 11: built-ins written unprefixed under a default XML Schema namespace', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('converts an element named like a built-in without a stack overflow', async function() {
        const { result, envelopes, consoleErrors } = await convertRecording(readRepro('i11.wsdl'), requestType);
        expect(consoleErrors).to.deep.equal([]);
        expect(getBodyContent(envelopes.Echo)).to.equal(
          '    <x1:BareDocument xmlns:x1="urn:ex:types">string</x1:BareDocument>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('populates the hello_world_fault request, response and fault examples', async function() {
        const { result } = await convertCorpus('hello_world_fault.wsdl', { requestType }),
          request = getRequests(getCollection(result)).find((item) => { return item.name === 'testDocLitFault'; }),
          examples = getExamples(request),
          response = getBodyContent(examples[0].body),
          fault = examples.find((example) => { return example.name.includes('fault'); }).body;
        expect(getBodyContent(getRequestBody(request))).to.equal(
          `    <BareDocument xmlns="${INTFAULT}">string</BareDocument>`);
        expect(response).to.match(new RegExp(`^    <BareDocumentResponse xmlns="${INTFAULT}" id="(\\d+)">\\n` +
          '      <company>string</company>\\n    </BareDocumentResponse>$'));
        expect(fault).to.match(new RegExp(`<int xmlns="${INTFAULT}">-?\\d+</int>`));
        if (requestType === 'SOAP') {
          expect(response).to.include(`<BareDocumentResponse xmlns="${INTFAULT}" id="100">`);
          expect(fault).to.match(new RegExp(`<detail>\\s*<int xmlns="${INTFAULT}">100</int>\\s*</detail>`));
          expect(result.warnings).to.deep.equal([]);
        }
        getAllBodies(getCollection(result)).forEach((body) => {
          expect(body).to.not.include('<error>');
          expect(body).to.not.include('could not be found');
        });
      });

      it('gives the axis1 echoStruct fields their built-in samples', async function() {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          request = getRequests(getCollection(result)).find((item) => { return item.name === 'echoStruct'; }),
          bodies = [getRequestBody(request), getExamples(request)[0].body];
        bodies.forEach((body) => {
          if (requestType === 'SOAP') {
            expect(body.replace(/>\s+</g, '><')).to.include('<varString xsi:type="xsd:string">string</varString>' +
              '<varInt xsi:type="xsd:int">100</varInt><varFloat xsi:type="xsd:float">2</varFloat>');
          }
          expectSamples(body, 'varString', requestType, 'string', /^string$/);
          expectSamples(body, 'varInt', requestType, '100', INTEGER);
          expectSamples(body, 'varFloat', requestType, '2', NUMBER);
        });
      });

      it('gives hello_world\'s unprefixed int elements the xsd:int sample', async function() {
        const { result } = await convertCorpus('hello_world.wsdl', { requestType }),
          bodies = getAllBodies(getCollection(result)),
          withElement = (localName) => {
            return bodies.filter((body) => { return getTexts(body, localName).length > 0; });
          };
        ['intElem', 'minor', 'major'].forEach((localName) => {
          expect(withElement(localName), localName).to.not.be.empty;
          withElement(localName).forEach((body) => { expectSamples(body, localName, requestType, '100', INTEGER); });
        });
        // requestType is a string in greetMe and an int in testNillable.
        if (requestType === 'SOAP') {
          expect(bodies.join('\n')).to.include('<requestType>100</requestType>');
        }
      });

      it('leaves an unprefixed reference to the schema\'s own type as before', async function() {
        const { result, envelopes } = await convertRecording(readRepro('i11-unprefixedOwnType.wsdl'), requestType);
        expect(getBodyContent(envelopes.Echo)).to.equal('    <x1:e xmlns:x1="urn:ex:types"/>');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('uses the WSDL root\'s XML Schema prefix for the built-ins of a default-namespace schema', async function() {
        const { result, envelopes, schemaStrings } = await convertRecording(readRepro('i11-rootXsdPrefix.wsdl'),
            requestType),
          envelope = envelopes.Echo;
        expect((/^<schema [^>]*>/).exec(schemaStrings[0])[0]).to.include(`xmlns:xs="${XSD}"`);
        expect(schemaStrings[0]).to.include('<element name="x" type="xs:int">');
        expect(schemaStrings[0]).to.include('<element name="when" type="xs:dateTime">');
        expectSamples(envelope, 'x', requestType, '100', INTEGER);
        expectSamples(envelope, 'label', requestType, 'string', /^string$/);
        expect(getTexts(envelope, 'when')[0]).to.match(/^\d{4}-\d{2}-\d{2}T/);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('reuses the prefix a schema binds to XML Schema beside its default namespace', async function() {
        const { envelopes, schemaStrings } = await convertRecording(readRepro('i11-xsdDefaultAndPrefix.wsdl'),
          requestType);
        expect(schemaStrings[0]).to.include('<element name="x" type="s:int">');
        expect(schemaStrings[0]).to.not.include('xmlns:xsd=');
        expectSamples(envelopes.Echo, 'x', requestType, '100', INTEGER);
        expectSamples(envelopes.Echo, 'y', requestType, '100', INTEGER);
      });

      it('writes an unprefixed ref="schema" (DataSet) as its prefixed form', async function() {
        const unprefixed = readRepro('i11-dataSet.wsdl'),
          prefixed = unprefixed.replace('ref="schema"', 'ref="xsd:schema"').replace('type="int"', 'type="xsd:int"')
            .replace('elementFormDefault="qualified">', `elementFormDefault="qualified" xmlns:xsd="${XSD}">`),
          { result, envelopes } = await convertRecording(unprefixed, requestType),
          expected = await convertRecording(prefixed, requestType);
        expect(envelopes.Echo).to.include('<xsd:schema/>');
        if (requestType === 'SOAP') {
          expect(envelopes.Echo).to.equal(expected.envelopes.Echo);
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          // count is random in HTTP mode.
          const withoutCount = (envelope) => { return envelope.replace(/<x1:count>[^<]*</, '<x1:count><'); };
          expect(withoutCount(envelopes.Echo)).to.equal(withoutCount(expected.envelopes.Echo));
        }
      });

      it('writes namespace-well-formed bodies for every repro', async function() {
        for (const fileName of REPROS) {
          const { result } = await convertRecording(readRepro(fileName), requestType);
          getAllBodies(getCollection(result)).forEach((body) => {
            expect(isNamespaceWellFormed(body), fileName).to.equal(true);
          });
        }
      });
    });
  });
});

describe('Issue 11: SchemaBuilderXSD.normalizeSchemaQNames under a default XML Schema namespace', function() {

  /**
   * Normalizes a schema tag whose default namespace is XML Schema
   * @param {object} schemaTag the schema tag, changed in place
   * @returns {object} the schema tag
   */
  function normalize(schemaTag) {
    const builder = new SchemaBuilderXSD();
    builder.knownSchemaNamespaces = new Set(['urn:ex']);
    builder.normalizeSchemaQNames(schemaTag, { '': XSD }, 'urn:ex', '@_');
    return schemaTag;
  }

  it('prefixes only the names xsd2jsonschema converts as built-ins', function() {
    const schemaTag = normalize({
      'element': [
        { '@_type': 'int' }, { '@_type': 'anyType' }, { '@_ref': 'schema' }, { '@_type': 'Own' },
        { '@_type': 'constructor' }, { '@_type': 'options' }
      ],
      'simpleType': { 'union': { '@_memberTypes': 'int Own' }, 'list': { '@_itemType': 'string' } }
    });
    expect(schemaTag.element.map((element) => { return element['@_type'] || element['@_ref']; }))
      .to.deep.equal(['xsd:int', 'xsd:anyType', 'xsd:schema', 'Own', 'constructor', 'options']);
    expect(schemaTag.simpleType.union['@_memberTypes']).to.equal('xsd:int Own');
    expect(schemaTag.simpleType.list['@_itemType']).to.equal('xsd:string');
    expect(schemaTag['@_xmlns:xsd']).to.equal(XSD);
  });

  it('reuses a prefix bound to XML Schema, else takes ns<n> when xsd is bound elsewhere', function() {
    expect(normalize({ '@_xmlns:xs': XSD, 'element': { '@_type': 'int' } }).element['@_type']).to.equal('xs:int');
    const schemaTag = normalize({ '@_xmlns:xsd': 'urn:ex', 'element': { '@_type': 'int' } });
    expect(schemaTag.element['@_type']).to.equal('ns0:int');
    expect(schemaTag['@_xmlns:ns0']).to.equal(XSD);
  });
});
