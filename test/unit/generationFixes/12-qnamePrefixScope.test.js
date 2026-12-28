const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { DOMParser } = require('@xmldom/xmldom'),
  { SchemaBuilderXSD } = require('../../../lib/utils/SchemaBuilderXSD'),
  { XSDToJsonSchemaParser } = require('../../../lib/XSDToJsonSchemaParser'),
  { WsdlParser } = require('../../../lib/WsdlParser'),
  { WsdlObject } = require('../../../lib/WSDLObject'),
  { WsdlInformationService11 } = require('../../../lib/WsdlInformationService11'),
  { XMLParser } = require('../../../lib/XMLParser'),
  { getElementsFromWSDL, getPrincipalPrefix } = require('../../../lib/WsdlParserCommon'),
  {
    CORPUS_DIR,
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getAllBodies,
    getBodyContent,
    isNamespaceWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  XSD = 'http://www.w3.org/2001/XMLSchema',
  SOAP_ENCODING = 'http://schemas.xmlsoap.org/soap/encoding/',
  ORDER_ID = '    <tns:OrderId xmlns:tns="urn:ex">string</tns:OrderId>',
  DECIMAL = /^-?\d+(\.\d+)?$/,
  REPROS = ['i12.wsdl', 'i12-inlineRestrictionPrefix.wsdl', 'i12-rootOnlyPrefix.wsdl', 'i12-wsdlDefaultUnprefixed.wsdl',
    'i12-sloppyDefaultWsdl.wsdl', 'i12-sloppyPrefix.wsdl', 'i12-nsTorture-nocdata.wsdl',
    'i12-rootPrefixOutsideType.wsdl', 'i12-extensionLocalPrefix.wsdl', 'i12-siblingPrefixRebound.wsdl',
    'i12-attributeNamePrefix.wsdl'];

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
 * Returns the start tag of the schema string with the given target namespace
 * @param {Array} schemaStrings the schema strings handed to xsd2jsonschema
 * @param {string} targetNamespace the target namespace
 * @returns {string} the schema string, undefined when there is none
 */
function getSchemaString(schemaStrings, targetNamespace) {
  return schemaStrings.find((schema) => {
    return (/^<[^>]*>/).exec(schema)[0].includes(`targetNamespace="${targetNamespace}"`);
  });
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
 * Returns the sample of a decimal: 2 in SOAP mode, a random number in HTTP mode
 * @param {string} envelope the envelope
 * @param {string} localName the local name of the decimal element
 * @param {string} requestType SOAP or HTTP
 * @returns {string} the sample, after checking it is one
 */
function getDecimalSample(envelope, localName, requestType) {
  const [sample] = getTexts(envelope, localName);
  expect(sample).to.match(requestType === 'SOAP' ? /^2$/ : DECIMAL);
  return sample;
}

/**
 * Parses a WSDL and builds its elements with the converter's schema builder
 * @param {string} content the WSDL text
 * @returns {object} the parsed WSDL
 */
function buildElements(content) {
  const parsedXml = new XMLParser().parseToObject(content),
    informationService = new WsdlInformationService11(),
    wsdlObject = new WsdlParser(informationService).assignNamespaces(new WsdlObject(), parsedXml);
  getElementsFromWSDL(parsedXml, getPrincipalPrefix(parsedXml, informationService.RootTagName),
    informationService.RootTagName, wsdlObject);
  return parsedXml;
}

describe('Issue 12: QName prefixes reach xsd2jsonschema with their scope', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('converts a restriction of soapenc:Array whose prefix the restriction declares', async function() {
        const { result, envelopes, consoleErrors } = await convertRecording(
          readRepro('i12-inlineRestrictionPrefix.wsdl'), requestType);
        expect(consoleErrors).to.deep.equal([]);
        expect(getBodyContent(envelopes.Lookup)).to.equal(ORDER_ID);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('declares on <xsd:schema> a prefix the WSDL root declares and only base= uses', async function() {
        // Issue 13 rewrites a restriction of soapenc:Array that names its member type, which then has no base=.
        const { result, envelopes, consoleErrors, schemaStrings } = await convertRecording(
            readRepro('i12-rootOnlyPrefix.wsdl').replace(' wsdl:arrayType="xsd:string[]"', ''), requestType),
          schema = getSchemaString(schemaStrings, 'urn:ex');
        expect(consoleErrors).to.deep.equal([]);
        expect(getBodyContent(envelopes.Lookup)).to.equal(ORDER_ID);
        expect((/^<xsd:schema [^>]*>/).exec(schema)[0]).to.include(`xmlns:soapenc="${SOAP_ENCODING}"`);
        expect(schema).to.include('<xsd:restriction base="soapenc:Array">');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('scopes a nested redeclaration of tns to its own element', async function() {
        const { result, envelopes, consoleErrors } = await convertRecording(readRepro('i12.wsdl'), requestType),
          total = getDecimalSample(envelopes.PlaceOrder, 'total', requestType);
        expect(consoleErrors).to.deep.equal([]);
        // customer is unqualified until GEN-XSD-ELEMENT-QUALIFICATION-FROM-TYPE-SCHEMA (next batch).
        expect(getBodyContent(envelopes.PlaceOrder)).to.equal([
          '    <tns:Order xmlns:tns="urn:ex">',
          '      <customer>',
          '        <name>string</name>',
          '      </customer>',
          `      <tns:total>${total}</tns:total>`,
          '    </tns:Order>'
        ].join('\n'));
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('keeps unprefixed own types under a WSDL default namespace working, as before', async function() {
        const { result, envelopes } = await convertRecording(readRepro('i12-wsdlDefaultUnprefixed.wsdl'),
          requestType);
        expect(getBodyContent(envelopes.PlaceOrder)).to.equal([
          '    <tns:Order xmlns:tns="urn:ex">',
          '      <tns:id>100</tns:id>',
          '    </tns:Order>'
        ].join('\n'));
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => { return warning.code === 'ELEMENT_NOT_FOUND'; }))
            .to.deep.equal([]);
        }
      });

      it('keeps unprefixed own types of a schema for another namespace working, as before', async function() {
        const { envelopes } = await convertRecording(readRepro('i12-sloppyDefaultWsdl.wsdl'), requestType);
        expect(getBodyContent(envelopes.Get)).to.equal([
          '    <t:Get xmlns:t="urn:ex:types">',
          '      <t:id>100</t:id>',
          '    </t:Get>'
        ].join('\n'));
      });

      it('keeps a tns QName that only resolves through the schema\'s own tns, as before', async function() {
        const { envelopes } = await convertRecording(readRepro('i12-sloppyPrefix.wsdl'), requestType);
        expect(getBodyContent(envelopes.Get)).to.equal([
          '    <Get xmlns="urn:ex:types">',
          '      <id>100</id>',
          '    </Get>'
        ].join('\n'));
      });

      it('converts ns-torture (CDATA removed) with its nested tns and sibling <x:schema> elements',
        async function() {
          const { result, envelopes, consoleErrors } = await convertRecording(readRepro('i12-nsTorture-nocdata.wsdl'),
              requestType),
            body = getBodyContent(envelopes.PlaceOrder),
            // Money's base="decimal" relies on the default XSD namespace (issue 11).
            total = getDecimalSample(envelopes.PlaceOrder, 'total', requestType);
          expect(consoleErrors).to.deep.equal([]);
          expect(body).to.equal([
            '    <Order xmlns="urn:acme:orders" currency="string">',
            '      <id>100</id>',
            '      <customer>',
            '        <name>string</name>',
            '      </customer>',
            `      <total>${total}</total>`,
            '    </Order>'
          ].join('\n'));
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([]);
          }
        });

      it('converts envelope-styles, whose restriction declares soapenc', async function() {
        const { result, consoleErrors } = await convertRecording(
          fs.readFileSync(path.join(CORPUS_DIR, 'envelope-styles.wsdl'), 'utf8'), requestType);
        expect(consoleErrors).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('resolves ref=, substitutionGroup=, memberTypes= and itemType= prefixes the WSDL root declares',
        async function() {
          const { result, envelopes, schemaStrings } = await convertRecording(
              readRepro('i12-rootPrefixOutsideType.wsdl'), requestType),
            schema = getSchemaString(schemaStrings, 'urn:ex');
          expect((/^<xsd:schema [^>]*>/).exec(schema)[0]).to.include('xmlns:sh="urn:shared"');
          expect(schema).to.include('substitutionGroup="sh:Note"');
          expect(schema).to.include('memberTypes="sh:Level sh:Flag"');
          expect(schema).to.include('itemType="sh:Level"');
          expect(getBodyContent(envelopes.PlaceOrder)).to.include([
            '    <tns:Order xmlns:tns="urn:ex" xmlns:sh="urn:shared">',
            '      <sh:Note>string</sh:Note>'
          ].join('\n'));
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([]);
          }
        });

      it('scopes a prefix an extension declares to the extension', async function() {
        const { result, envelopes } = await convertRecording(readRepro('i12-extensionLocalPrefix.wsdl'),
            requestType),
          envelope = envelopes.PlaceOrder;
        expect(getTexts(envelope, 'id')).to.deep.equal(['100']);
        expect(getTexts(envelope, 'extra')).to.deep.equal(['string']);
        expect(getTexts(envelope, 'total')).to.deep.equal([getDecimalSample(envelope, 'total', requestType)]);
        expect(envelope).to.not.include('could not be found');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('gives a prefix bound to different namespaces in sibling elements its own prefix in each',
        async function() {
          const { result, envelopes, schemaStrings } = await convertRecording(
              readRepro('i12-siblingPrefixRebound.wsdl'), requestType),
            schema = getSchemaString(schemaStrings, 'urn:ex'),
            envelope = envelopes.PlaceOrder;
          expect((/^<xsd:schema [^>]*>/).exec(schema)[0]).to.include('xmlns:p="urn:a" xmlns:ns0="urn:b"');
          expect(schema).to.include('<xsd:element name="first" type="p:Alpha">');
          expect(schema).to.include('<xsd:element name="second" type="ns0:Beta">');
          // The nested default namespace is rewritten explicitly too.
          expect(schema).to.include('<xsd:element name="third" xmlns="urn:b" type="ns0:Beta">');
          expect(getTexts(envelope, 'alpha')).to.deep.equal(['string']);
          expect(getTexts(envelope, 'beta')).to.deep.equal(['100', '100']);
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([]);
          }
        });

      it('declares on <xsd:schema> a nested prefix only an attribute name uses', async function() {
        const { schemaStrings } = await convertRecording(readRepro('i12-attributeNamePrefix.wsdl'), requestType),
          schema = getSchemaString(schemaStrings, 'urn:ex');
        expect((/^<xsd:schema [^>]*>/).exec(schema)[0]).to.include(
          'xmlns:xmime="http://www.w3.org/2005/05/xmlmime"');
        expect(schema.match(/xmlns:xmime=/g)).to.have.length(1);
        expect(schema).to.include('<xsd:attribute ref="xml:lang">');
        expect(isNamespaceWellFormed(schema)).to.equal(true);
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

  it('leaves the parsed WSDL as it was', function() {
    const parsedXml = buildElements(readRepro('i12.wsdl')),
      schema = parsedXml['wsdl:definitions']['wsdl:types']['xsd:schema'][0],
      customer = schema['xsd:element']['xsd:complexType']['xsd:sequence']['xsd:element'][0];
    expect(customer['@_xmlns:tns']).to.equal('urn:shared');
    expect(customer['@_type']).to.equal('tns:Customer');
    expect(Object.keys(schema).filter((key) => { return key.startsWith('@_xmlns'); })).to.deep.equal([]);
  });
});

describe('Issue 12: SchemaBuilderXSD.normalizeSchemaQNames', function() {

  /**
   * Normalizes a schema tag with the given schemas known in the WSDL
   * @param {object} schemaTag the schema tag, changed in place
   * @param {object} sourceScope the namespaces in scope on it in the WSDL
   * @param {Array} known the target namespaces of the WSDL's schemas
   * @returns {object} the schema tag
   */
  function normalize(schemaTag, sourceScope, known = ['urn:ex', 'urn:a', 'urn:b']) {
    const builder = new SchemaBuilderXSD();
    builder.knownSchemaNamespaces = new Set(known);
    builder.normalizeSchemaQNames(schemaTag, sourceScope, 'urn:ex', '@_');
    return schemaTag;
  }

  it('rewrites every QName of a memberTypes list', function() {
    const schemaTag = normalize({
      '@_xmlns:xsd': XSD,
      '@_xmlns:p': 'urn:a',
      'xsd:simpleType': {
        '@_name': 'U',
        'xsd:union': { '@_xmlns:p': 'urn:b', '@_xmlns:q': 'urn:a', '@_memberTypes': ' p:B  q:A xsd:int ' }
      },
      'xsd:element': { '@_name': 'e', '@_xmlns:p': 'urn:b', '@_type': 'p:B' }
    }, { xsd: XSD, p: 'urn:a' });
    expect(schemaTag['xsd:simpleType']['xsd:union']).to.deep.equal({ '@_memberTypes': 'ns0:B q:A xsd:int' });
    expect(schemaTag['xsd:element']).to.deep.equal({ '@_name': 'e', '@_type': 'ns0:B' });
    expect(schemaTag['@_xmlns:ns0']).to.equal('urn:b');
    expect(schemaTag['@_xmlns:q']).to.equal('urn:a');
  });

  it('declares xsd, else ns<n>, when the prefix written is bound to another namespace', function() {
    const schemaTag = normalize({
      '@_xmlns:p': 'urn:ex',
      '@_xmlns:xsd': 'urn:b',
      'xsd:element': [
        { '@_name': 'a', '@_xmlns:p': XSD, '@_type': 'p:int' },
        { '@_name': 'b', '@_xmlns': 'urn:a', '@_type': 'Alpha' }
      ]
    }, { p: 'urn:ex', xsd: 'urn:b' });
    expect(schemaTag['xsd:element'][0]['@_type']).to.equal('ns0:int');
    expect(schemaTag['@_xmlns:ns0']).to.equal(XSD);
    expect(schemaTag['xsd:element'][1]['@_type']).to.equal('ns1:Alpha');
    expect(schemaTag['@_xmlns:ns1']).to.equal('urn:a');
    expect(normalize({ 'xsd:element': { '@_xmlns:p': XSD, '@_type': 'p:int' }, '@_xmlns:p': 'urn:ex' },
      { p: 'urn:ex' })['xsd:element']['@_type']).to.equal('xsd:int');
  });

  it('leaves xml:, undeclared prefixes and unprefixed names under XSD or the target namespace as written', function() {
    const schemaTag = normalize({
      '@_xmlns:xsd': XSD,
      'xsd:attribute': { '@_ref': 'xml:lang' },
      'xsd:element': [
        { '@_name': 'a', '@_type': 'nope:T' },
        { '@_name': 'b', '@_type': 'Own' },
        { '@_name': 'c', '@_xmlns': 'urn:ex', '@_type': 'T' }
      ]
    }, { '': XSD, xsd: XSD });
    expect(schemaTag['xsd:attribute']['@_ref']).to.equal('xml:lang');
    expect(schemaTag['xsd:element'].map((element) => { return element['@_type']; }))
      .to.deep.equal(['nope:T', 'Own', 'T']);
    expect(Object.keys(schemaTag).filter((key) => { return key.startsWith('@_xmlns'); }))
      .to.deep.equal(['@_xmlns:xsd']);
  });

  it('leaves a prefix bound to an unknown namespace as written when <schema> binds it to another', function() {
    const schemaTag = normalize({ '@_xmlns:tns': 'urn:ex:types', 'xsd:element': { '@_type': 'tns:T' } },
      { tns: 'urn:ex' }, ['urn:ex:types']);
    expect(schemaTag['xsd:element']['@_type']).to.equal('tns:T');
    expect(normalize({ '@_xmlns:tns': 'urn:ex:types', 'xsd:element': { '@_type': 'tns:T' } },
      { tns: 'urn:ex' }, ['urn:ex:types', 'urn:ex'])['xsd:element']['@_type']).to.equal('ns0:T');
  });
});
