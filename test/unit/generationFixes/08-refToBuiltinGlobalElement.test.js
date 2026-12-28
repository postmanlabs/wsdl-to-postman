const expect = require('chai').expect,
  { DOMParser } = require('@xmldom/xmldom'),
  { Xsd2JsonSchema } = require('../../../assets/xsd2jsonschemafaker'),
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
    isNamespaceWellFormed,
    getAllCases
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  DATE_TIME = /^-?\d{4,}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
  // The schema of a repro, with the namespaces the converter declares on its copy.
  SCHEMA_DECLARATIONS = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:o"',
  // Bodies that are not namespace-well-formed for reasons owned by later issues, keyed by case name.
  KNOWN_MALFORMED = {
    // Issue 13: SOAP-encoded arrays render as an invalid <@_...:arrayType/> element.
    'corpus/axis1-interop-rpc-encoded.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    'corpus/envelope-styles.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    'repros/i13.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    'repros/i13b.wsdl': (body) => { return (/<@_[\w.-]+:arrayType/).test(body); },
    // Issue 28: enumeration values such as 'R&D' and '<none>' are not escaped.
    'repros/i28.wsdl': (body) => { return body.includes('R&D'); }
  },
  WCF_WRAPPER = [
    '    <CustomWrapperName xmlns="http://mycustomwrappernamespace.com" xmlns:tns="http://tempuri.org/" ' +
      'xmlns:q3="CustomNamespace">',
    '      <tns:Date_of_Request>2000-01-01T00:00:00.000Z</tns:Date_of_Request>',
    '      <tns:Transaction_Amount>100</tns:Transaction_Amount>',
    '      <q3:Customer_Name>string</q3:Customer_Name>',
    '    </CustomWrapperName>'
  ].join('\n');

/**
 * Converts a repro while recording every console.error call, and returns its first request
 * @param {string} fileName the repro file name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, request, envelope, consoleErrors }
 */
async function convertRepro(fileName, requestType) {
  const consoleError = console.error,
    consoleErrors = [];
  console.error = (...args) => { consoleErrors.push(args); };
  try {
    const { result } = await convertWsdl(readRepro(fileName), { requestType }),
      request = getRequests(getCollection(result))[0];
    return { result, request, envelope: getRequestBody(request), consoleErrors };
  }
  finally {
    console.error = consoleError;
  }
}

/**
 * Returns the elements of a namespace and local name in a document
 * @param {string} xml the document
 * @param {string} namespace the namespace
 * @param {string} localName the local name
 * @returns {Array} the DOM elements
 */
function getElementsNS(xml, namespace, localName) {
  return Array.from(new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS(namespace, localName));
}

/**
 * Converts the schema of a repro with xsd2jsonschema alone
 * @param {string} fileName the repro file name
 * @returns {object} { definitions, unresolved } the JSON Schema definitions and the unresolved forward references
 */
function convertReproSchema(fileName) {
  const xs2js = new Xsd2JsonSchema(),
    schema = readRepro(fileName).match(/<xsd:schema[\s\S]*<\/xsd:schema>/)[0]
      .replace('<xsd:schema', SCHEMA_DECLARATIONS),
    converted = xs2js.processAllSchemas({ schemas: { 'schema_0.xsd': schema } });
  return {
    definitions: converted['schema_0.xsd'].getJsonSchema().definitions,
    unresolved: xs2js.namespaceManager.unresolvedForwardReferences
  };
}

describe('Issue 8: a ref to a global element of a built-in type', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes a backward ref with the sample of its type', async function() {
        const { envelope } = await convertRepro('i8-backwardRef.wsdl', requestType);
        expect(getBodyContent(envelope)).to.equal([
          '    <tns:Order xmlns:tns="urn:o">',
          '      <tns:Comment>string</tns:Comment>',
          '      <tns:id>string</tns:id>',
          '    </tns:Order>'
        ].join('\n'));
      });

      it('writes the forward refs of the repro, the repeated one twice, without console.error', async function() {
        const { envelope, consoleErrors } = await convertRepro('i8.wsdl', requestType),
          content = getBodyContent(envelope);
        expect(consoleErrors).to.deep.equal([]);
        expect(content).to.match(new RegExp('^    <tns:Order xmlns:tns="urn:o">\\n' +
          '      <tns:Comment>string</tns:Comment>\\n' +
          '      <tns:Tag>-?\\d+</tns:Tag>\\n' +
          '      <tns:Tag>-?\\d+</tns:Tag>\\n' +
          '      <tns:id>string</tns:id>\\n' +
          '    </tns:Order>$'));
      });

      it('writes a ref to a global element of an anonymous simpleType with its value', async function() {
        const { envelope } = await convertRepro('i8-anonymousSimpleType.wsdl', requestType);
        expect(getBodyContent(envelope)).to.equal([
          '    <tns:Order xmlns:tns="urn:o">',
          '      <tns:Item>Z</tns:Item>',
          '    </tns:Order>'
        ].join('\n'));
      });

      it('writes a backward ref with maxOccurs twice', async function() {
        const { envelope } = await convertRepro('i8-backwardRefMaxOccurs.wsdl', requestType);
        expect(getBodyContent(envelope)).to.equal([
          '    <tns:Order xmlns:tns="urn:o">',
          '      <tns:Item>100</tns:Item>',
          '      <tns:Item>100</tns:Item>',
          '      <tns:id>string</tns:id>',
          '    </tns:Order>'
        ].join('\n'));
      });

      it('writes a cross-namespace dateTime ref in its namespace, with every prefix declared', async function() {
        const { envelope } = await convertRepro('i8-crossNamespace.wsdl', requestType),
          items = getElementsNS(envelope, 'urn:a', 'Item');
        expect(isNamespaceWellFormed(envelope)).to.equal(true);
        expect(items).to.have.length(1);
        expect(items[0].textContent).to.match(DATE_TIME);
        expect(getElementsNS(envelope, 'urn:o', 'id')).to.have.length(1);
      });

      it('writes a cross-namespace ref to an element of a named simpleType without a double prefix',
        async function() {
          const { envelope } = await convertRepro('i8-crossNamespaceNamedType.wsdl', requestType),
            items = getElementsNS(envelope, 'urn:a', 'Item');
          expect(isNamespaceWellFormed(envelope)).to.equal(true);
          expect(envelope).to.not.include('tns:a:');
          expect(items).to.have.length(1);
          expect(items[0].textContent).to.match(DATE_TIME);
        });

      it('declares the prefix of a cross-namespace ref to a complex element and qualifies its fields',
        async function() {
          const { envelope } = await convertRepro('i8-crossNamespaceComplex.wsdl', requestType);
          expect(isNamespaceWellFormed(envelope)).to.equal(true);
          expect(getBodyContent(envelope)).to.equal([
            '    <tns:Order xmlns:tns="urn:o" xmlns:a="urn:a">',
            '      <a:Item>',
            '        <a:v>string</a:v>',
            '      </a:Item>',
            '      <tns:id>string</tns:id>',
            '    </tns:Order>'
          ].join('\n'));
        });

      it('resolves a ref to the element of its namespace when another schema has one of the same name',
        async function() {
          const { envelope } = await convertRepro('i8-sameNameOtherNamespaces.wsdl', requestType),
            booleans = getElementsNS(envelope, 'urn:b', 'Item'),
            integers = getElementsNS(envelope, 'urn:a', 'Item');
          expect(isNamespaceWellFormed(envelope)).to.equal(true);
          expect(booleans.map((item) => { return item.textContent; })).to.deep.equal(['true', 'true']);
          expect(integers.map((item) => { return item.textContent; })).to.deep.equal(['100', '100']);
        });

      it('writes a ref whose prefix the ref node binds to another namespace with a free prefix', async function() {
        const { envelope } = await convertRepro('i8-prefixRebound.wsdl', requestType);
        expect(isNamespaceWellFormed(envelope)).to.equal(true);
        expect(getElementsNS(envelope, 'urn:a', 'D')).to.have.length(1);
        expect(getElementsNS(envelope, 'urn:o', 'id')).to.have.length(1);
        expect(getBodyContent(envelope)).to.include('<tns:Order xmlns:tns="urn:o" xmlns:ns0="urn:a">');
      });

      it('resolves refs written the same in one schema with the prefix bound to different namespaces',
        async function() {
          const { envelope } = await convertRepro('i8-prefixReboundTwice.wsdl', requestType);
          expect(isNamespaceWellFormed(envelope)).to.equal(true);
          expect(getElementsNS(envelope, 'urn:a', 'Item').map((item) => { return item.textContent; }))
            .to.deep.equal(['100']);
          expect(getElementsNS(envelope, 'urn:b', 'Item').map((item) => { return item.textContent; }))
            .to.deep.equal(['true', 'true']);
        });

      it('gives two namespaces written with the same prefix in different schemas their own prefixes',
        async function() {
          const { envelope } = await convertRepro('i8-prefixReused.wsdl', requestType);
          expect(isNamespaceWellFormed(envelope)).to.equal(true);
          expect(getElementsNS(envelope, 'urn:b', 'B')).to.have.length(1);
          expect(getElementsNS(envelope, 'urn:b', 'Wrap')).to.have.length(1);
          expect(getElementsNS(envelope, 'urn:a', 'D')).to.have.length(1);
        });

      it('writes the WCF message contract refs with their types and declared prefixes', async function() {
        const { result } = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' }),
          requests = getRequests(getCollection(result)).filter((request) => {
            return request.name.startsWith('MessageContractRequestReply');
          });
        expect(requests).to.have.length(20);
        requests.forEach((request) => {
          [getRequestBody(request)].concat(getExamples(request).map((example) => { return example.body; }))
            .filter((body) => { return body.includes('CustomWrapperName'); })
            .forEach((body) => {
              const content = getBodyContent(body);
              expect(isNamespaceWellFormed(body)).to.equal(true);
              expect(content).to.not.include('default value');
              if (requestType === 'SOAP') {
                expect(content).to.equal(WCF_WRAPPER);
              }
              else {
                expect(getElementsNS(body, 'http://tempuri.org/', 'Date_of_Request')[0].textContent)
                  .to.match(DATE_TIME);
                expect(getElementsNS(body, 'CustomNamespace', 'Customer_Name')[0].textContent).to.equal('string');
              }
            });
        });
      });

      it('writes the p:note ref of xsd-features with its string sample', async function() {
        const { result } = await convertCorpus('xsd-features.wsdl', { requestType }),
          hold = getRequests(getCollection(result)).find((request) => { return request.name === 'Hold'; }),
          body = getRequestBody(hold);
        expect(body).to.include('<f:holder xmlns:f="urn:acme:features" xmlns:p="urn:acme:plain">');
        expect(body).to.include('      <f:inlineEnum>x</f:inlineEnum>\n      <p:note>string</p:note>\n');
        expect(isNamespaceWellFormed(body)).to.equal(true);
      });
    });
  });

  it('reports no warning for the forward refs of the repro in SOAP mode', async function() {
    const { result } = await convertRepro('i8.wsdl', 'SOAP');
    expect(result.warnings).to.deep.equal([]);
  });
});

describe('Issue 8: local patch of handleElementGlobal (assets/PATCHES.md)', function() {
  it('gives a global element of a built-in type a definition that a forward ref resolves to', function() {
    const { definitions, unresolved } = convertReproSchema('i8.wsdl');
    expect(unresolved).to.deep.equal([]);
    expect(definitions.Comment).to.deep.equal({ type: 'string' });
    expect(definitions.Order.properties['tns:Comment']).to.deep.equal({ $ref: '#/definitions/Comment' });
  });

  it('gives a backward ref to a global element of a built-in type a $ref', function() {
    const { definitions } = convertReproSchema('i8-backwardRef.wsdl');
    expect(definitions.Order.properties['tns:Comment']).to.deep.equal({ $ref: '#/definitions/Comment' });
  });
});

describe('Issue 8: generated bodies across the corpus and repros', function() {
  // Every corpus fixture and repro is converted, which takes longer than the default 2 seconds.
  // eslint-disable-next-line no-invalid-this
  this.timeout(120000);

  MODES.forEach((requestType) => {
    it(`declare every prefix they use (${requestType})`, async function() {
      const problems = [],
        excluded = new Set();
      let checkedBodies = 0;
      for (const testCase of getAllCases()) {
        let conversion;
        try {
          conversion = await testCase.convert({ requestType });
        }
        catch (error) {
          // A definition the converter rejects has no bodies to check.
          continue;
        }
        if (!conversion.result || !conversion.result.result) {
          continue;
        }
        for (const body of getAllBodies(getCollection(conversion.result))) {
          // Issue 23: a message without parts gets no envelope, so its body is empty.
          if (body === '') {
            continue;
          }
          checkedBodies++;
          if (isNamespaceWellFormed(body)) {
            continue;
          }
          if (KNOWN_MALFORMED[testCase.name] && KNOWN_MALFORMED[testCase.name](body)) {
            excluded.add(testCase.name);
          }
          else {
            problems.push(`${testCase.name}: not namespace-well-formed`);
          }
        }
      }
      expect(checkedBodies).to.be.above(100);
      expect(problems).to.deep.equal([]);
      // Every exclusion is still needed, so a fix of its issue makes this test name it.
      expect([...excluded].sort()).to.deep.equal(Object.keys(KNOWN_MALFORMED).sort());
    });
  });
});
