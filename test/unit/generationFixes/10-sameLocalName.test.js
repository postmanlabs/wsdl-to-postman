const expect = require('chai').expect,
  { DOMParser } = require('@xmldom/xmldom'),
  { SchemaBuilderXSD } = require('../../../lib/utils/SchemaBuilderXSD'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getBodyContent,
    isNamespaceWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  REPROS = ['i10.wsdl', 'i10-sameTypeName.wsdl', 'i10-sameSimpleTypeName.wsdl', 'i10-threeSchemas.wsdl',
    'i10-sameGroupName.wsdl', 'i10-sameAttributeName.wsdl', 'i10-sameRecursiveTypeName.wsdl',
    'i10-partPrefixScope.wsdl'];

/**
 * Converts a repro and returns its request envelopes by operation name
 * @param {string} fileName the repro file name
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, envelopes }
 */
async function convertRepro(fileName, requestType) {
  const { result } = await convertWsdl(readRepro(fileName), { requestType }),
    envelopes = {};
  getRequests(getCollection(result)).forEach((request) => {
    envelopes[request.name] = getRequestBody(request);
  });
  return { result, envelopes };
}

/**
 * Returns the text of the elements of a namespace and local name in a document
 * @param {string} xml the document
 * @param {string} namespace the namespace
 * @param {string} localName the local name
 * @returns {Array} the texts
 */
function getTextsNS(xml, namespace, localName) {
  return Array.from(new DOMParser().parseFromString(xml, 'text/xml').getElementsByTagNameNS(namespace, localName))
    .map((element) => { return element.textContent; });
}

/**
 * Builds a WSDL whose schemas urn:a and urn:b each declare a global attribute lang, and whose urn:b element
 * BRequest refs the given attributes
 * @param {string} bAttribute the declaration of lang in urn:b, empty for none
 * @param {Array} refs the attribute refs of BRequest
 * @returns {string} the WSDL text
 */
function buildAttributeWsdl(bAttribute, refs) {
  return readRepro('i10-sameAttributeName.wsdl')
    .replace('<xsd:attribute name="lang" type="xsd:int"/>', bAttribute)
    .replace('<xsd:attribute ref="b:lang"/>', refs.map((ref) => { return `<xsd:attribute ref="${ref}"/>`; }).join(''))
    .replace(/(<xsd:schema targetNamespace="urn:b"[^>]*>)/, '$1<xsd:import namespace="urn:a"/>');
}

describe('Issue 10: same local name in different schemas', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('gives each message part the global element of its namespace', async function() {
        const { envelopes } = await convertRepro('i10.wsdl', requestType);
        expect(getBodyContent(envelopes.DoA)).to.equal([
          '    <a:Request xmlns:a="urn:a">',
          '      <a:alpha>string</a:alpha>',
          '    </a:Request>'
        ].join('\n'));
        expect(getBodyContent(envelopes.DoB)).to.equal([
          '    <b:Request xmlns:b="urn:b">',
          '      <b:beta>100</b:beta>',
          '    </b:Request>'
        ].join('\n'));
      });

      it('resolves a same-file type reference to its own schema\'s complexType', async function() {
        const { envelopes } = await convertRepro('i10-sameTypeName.wsdl', requestType);
        // fee's child is unqualified, as urn:shared has no elementFormDefault.
        expect(getBodyContent(envelopes.PlaceOrder)).to.equal([
          '    <tns:Order xmlns:tns="urn:ex">',
          '      <tns:total>',
          '        <tns:amount>100</tns:amount>',
          '      </tns:total>',
          '      <tns:fee>',
          '        <value>string</value>',
          '      </tns:fee>',
          '    </tns:Order>'
        ].join('\n'));
      });

      it('gives each element the enumeration of its own schema\'s simpleType', async function() {
        const { envelopes } = await convertRepro('i10-sameSimpleTypeName.wsdl', requestType);
        expect(getBodyContent(envelopes.DoA)).to.equal([
          '    <a:ARequest xmlns:a="urn:a">',
          '      <a:code>ALPHA</a:code>',
          '    </a:ARequest>'
        ].join('\n'));
        expect(getBodyContent(envelopes.DoB)).to.equal([
          '    <b:BRequest xmlns:b="urn:b">',
          '      <b:code>BETA</b:code>',
          '    </b:BRequest>'
        ].join('\n'));
      });

      it('resolves elements and types when three schemas share their names', async function() {
        const { envelopes } = await convertRepro('i10-threeSchemas.wsdl', requestType);
        [['DoA', 'a', 'alpha', 'string'], ['DoB', 'b', 'beta', '100'], ['DoC', 'c', 'gamma', 'true']]
          .forEach(([operation, prefix, field, value]) => {
            expect(getBodyContent(envelopes[operation])).to.equal([
              `    <${prefix}:Price xmlns:${prefix}="urn:${prefix}">`,
              `      <${prefix}:money>`,
              `        <${prefix}:${field}>${value}</${prefix}:${field}>`,
              `      </${prefix}:money>`,
              `    </${prefix}:Price>`
            ].join('\n'));
          });
      });

      it('expands a group ref with its own schema\'s group', async function() {
        const { envelopes } = await convertRepro('i10-sameGroupName.wsdl', requestType);
        expect(getTextsNS(envelopes.DoA, 'urn:a', 'alpha')).to.deep.equal(['string']);
        expect(getTextsNS(envelopes.DoA, 'urn:a', 'beta')).to.deep.equal([]);
        expect(getTextsNS(envelopes.DoB, 'urn:b', 'beta')).to.deep.equal(['100']);
        expect(getTextsNS(envelopes.DoB, 'urn:b', 'alpha')).to.deep.equal([]);
      });

      it('gives an attribute ref its own schema\'s global attribute', async function() {
        const { envelopes } = await convertRepro('i10-sameAttributeName.wsdl', requestType);
        expect(getBodyContent(envelopes.DoA)).to.include('<a:ARequest xmlns:a="urn:a" a:lang="en">');
        expect(getBodyContent(envelopes.DoB)).to.include('<b:BRequest xmlns:b="urn:b" b:lang="100">');
      });

      it('still resolves an attribute ref to another schema\'s global attribute of a shared name',
        async function() {
          const { result } = await convertWsdl(buildAttributeWsdl('<xsd:attribute name="lang" type="xsd:int"/>',
              ['b:lang', 'a:lang']), { requestType }),
            body = getRequestBody(getRequests(getCollection(result))[1]);
          expect(body).to.include(' b:lang="100"');
          // Only the value: the attribute's prefix is still doubled (b:a:lang), a separate defect.
          expect(body).to.match(/a:lang="en"/);
        });

      it('leaves a ref to an attribute its schema does not declare unresolved', async function() {
        const { result } = await convertWsdl(buildAttributeWsdl('', ['b:lang']), { requestType }),
          body = getRequestBody(getRequests(getCollection(result))[1]);
        expect(body).to.include(' b:lang="The element or type could not be found b:lang"');
      });

      it('resolves a recursive type of a shared name to its own schema', async function() {
        const { envelopes } = await convertRepro('i10-sameRecursiveTypeName.wsdl', requestType);
        expect(getBodyContent(envelopes.DoA)).to.equal([
          '    <a:ARequest xmlns:a="urn:a">',
          '      <a:node>',
          '        <a:id>string</a:id>',
          '        <a:parent/>',
          '      </a:node>',
          '    </a:ARequest>'
        ].join('\n'));
        expect(getBodyContent(envelopes.DoB)).to.equal([
          '    <b:BRequest xmlns:b="urn:b">',
          '      <b:node>',
          '        <b:num>100</b:num>',
          '        <b:parent/>',
          '      </b:node>',
          '    </b:BRequest>'
        ].join('\n'));
      });

      it('resolves a part prefix declared on the wsdl:message or the wsdl:part', async function() {
        const { envelopes } = await convertRepro('i10-partPrefixScope.wsdl', requestType),
          header = (/<soap:Header>([\s\S]*)<\/soap:Header>/).exec(envelopes.DoA)[1];
        expect(getBodyContent(envelopes.DoA)).to.equal([
          '    <p:Request xmlns:p="urn:a">',
          '      <p:alpha>string</p:alpha>',
          '    </p:Request>'
        ].join('\n'));
        expect(getBodyContent(envelopes.DoB)).to.equal([
          '    <Request xmlns="urn:b">',
          '      <beta>100</beta>',
          '    </Request>'
        ].join('\n'));
        expect(getTextsNS(header, 'urn:b', 'beta')).to.deep.equal(['100']);
        expect(getTextsNS(header, 'urn:a', 'alpha')).to.deep.equal([]);
      });

      it('names a missing part element in the namespace its message declares', async function() {
        const wsdl = readRepro('i10-partPrefixScope.wsdl')
            .replace('<wsdl:part name="p" element="p:Request"/></wsdl:message>\n  <wsdl:message name="BHeader">',
              '<wsdl:part name="p" element="p:Gone"/></wsdl:message>\n  <wsdl:message name="BHeader">'),
          { result } = await convertWsdl(wsdl, { requestType }),
          request = getRequests(getCollection(result)).find((item) => { return item.name === 'DoB'; });
        expect(getBodyContent(getRequestBody(request))).to.equal(
          '    <p:Gone xmlns:p="urn:b">The element or type could not be found p:Gone</p:Gone>');
      });

      it('writes the enc:Address part of envelope-styles with urn:acme:enc\'s Address', async function() {
        const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
          requests = getRequests(getCollection(result)).filter((request) => {
            return request.name === 'LegacyQuote';
          });
        expect(requests).to.not.be.empty;
        requests.forEach((request) => {
          const body = getBodyContent(getRequestBody(request));
          // Issue 13 still writes the enc:ArrayOfString part as an invalid <@_soapenc:arrayType/> element.
          expect(body).to.include([
            '      <Address>',
            '        <street>string</street>',
            '        <zip>100</zip>',
            '      </Address>'
          ].join('\n'));
          expect(body).to.not.include('city');
        });
      });

      it('writes namespace-well-formed bodies for every repro', async function() {
        for (const fileName of REPROS) {
          const { envelopes } = await convertRepro(fileName, requestType);
          Object.keys(envelopes).forEach((operation) => {
            expect(isNamespaceWellFormed(envelopes[operation]), `${fileName} ${operation}`).to.equal(true);
          });
        }
      });
    });
  });

  it('reports no warning for the repros in SOAP mode', async function() {
    for (const fileName of REPROS) {
      const { result } = await convertRepro(fileName, 'SOAP');
      expect(result.warnings, fileName).to.deep.equal([]);
    }
  });
});

describe('Issue 10: mergeAllSchemaDefinitionsInOne', function() {
  /**
   * Returns a json schema of xsd2jsonschema's shape
   * @param {number} index the schema index
   * @param {object} definitions the definitions
   * @param {object} globalAttributes the global attributes
   * @returns {object} the json schema
   */
  function jsonSchema(index, definitions, globalAttributes) {
    return { $id: `schema_${index}.json`, definitions, globalAttributes };
  }

  it('names its own schema in the same-file references to a renamed definition', function() {
    const merged = new SchemaBuilderXSD().mergeAllSchemaDefinitionsInOne([
      jsonSchema(0, { Money: { properties: { value: { type: 'string' } } } }),
      jsonSchema(1, {
        Order: { properties: {
          total: { $ref: '#/definitions/Money' },
          fee: { $ref: 'schema_0.json#/definitions/Money' },
          items: { type: 'array', items: [{ $ref: '#/definitions/Item' }] }
        } },
        Money: { properties: { amount: { type: 'integer' } } },
        Item: { properties: { price: { $ref: '#/definitions/Money' } } }
      })
    ]);
    expect(Object.keys(merged.definitions)).to.deep.equal(['Money', 'Order', 'schema_1.json/Money', 'Item']);
    expect(merged.definitions.Order.properties).to.deep.equal({
      total: { $ref: 'schema_1.json#/definitions/Money' },
      fee: { $ref: 'schema_0.json#/definitions/Money' },
      items: { type: 'array', items: [{ $ref: '#/definitions/Item' }] }
    });
    expect(merged.definitions.Item.properties.price.$ref).to.equal('schema_1.json#/definitions/Money');
  });

  it('keys each later schema of three sharing a name by its id and rewrites its own references', function() {
    const merged = new SchemaBuilderXSD().mergeAllSchemaDefinitionsInOne([0, 1, 2].map((index) => {
      return jsonSchema(index, {
        Money: { properties: { ['f' + index]: { type: 'string' } } },
        [`Price${index}`]: { properties: { money: { $ref: '#/definitions/Money' } } }
      });
    }));
    expect(merged.definitions.Price0.properties.money.$ref).to.equal('#/definitions/Money');
    expect(merged.definitions.Price1.properties.money.$ref).to.equal('schema_1.json#/definitions/Money');
    expect(merged.definitions.Price2.properties.money.$ref).to.equal('schema_2.json#/definitions/Money');
    expect(Object.keys(merged.definitions['schema_2.json/Money'].properties)).to.deep.equal(['f2']);
  });

  it('keys a later schema\'s global attribute of a shared name by its id', function() {
    const merged = new SchemaBuilderXSD().mergeAllSchemaDefinitionsInOne([
      jsonSchema(0, {}, { lang: { enum: ['en'] } }),
      jsonSchema(1, {}, { lang: { type: 'integer' }, code: { type: 'string' } })
    ]);
    expect(merged.globalAttributes).to.deep.equal({
      lang: { enum: ['en'] },
      'schema_1.json/lang': { type: 'integer' },
      code: { type: 'string' }
    });
  });
});

describe('Issue 10: findDefinitionByReference', function() {
  const builder = new SchemaBuilderXSD(),
    candidates = [{ name: 'Money', from: 0 }, { name: 'schema_1.json/Money', from: 1 }, { name: 'lang', from: 0 },
      { name: 'schema_1.json/lang', from: 1 }];

  it('takes the definition keyed by the schema the reference names', function() {
    expect(builder.findDefinitionByReference('schema_1.json#/definitions/Money', 'Money', candidates).from)
      .to.equal(1);
    expect(builder.findDefinitionByReference('schema_1.json#/globalAttributes/b:lang', 'b:lang', candidates).from)
      .to.equal(1);
  });

  it('falls back to the local name for a reference into the first schema of a name', function() {
    expect(builder.findDefinitionByReference('schema_0.json#/definitions/Money', 'Money', candidates).from)
      .to.equal(0);
    expect(builder.findDefinitionByReference('#/definitions/Money', 'Money', candidates).from).to.equal(0);
    expect(builder.findDefinitionByReference('FORWARD_REFERENCE#/to/urn:a/Money', 'Money', candidates).from)
      .to.equal(0);
  });
});
