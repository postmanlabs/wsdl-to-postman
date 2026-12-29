const expect = require('chai').expect,
  { XMLParser } = require('../../../lib/XMLParser'),
  { SchemaBuilderXSD } = require('../../../lib/utils/SchemaBuilderXSD'),
  {
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getAllBodies,
    buildWsdl,
    getBodyContent
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  STRING = (name) => { return `<tns:${name}>string</tns:${name}>`; },
  WILDCARD = '<xsd:any namespace="##other" processContents="lax"/>',
  BASE = '<xsd:complexType name="Base"><xsd:sequence><xsd:element name="userId" type="xsd:string"/>' +
    '</xsd:sequence></xsd:complexType>';

/**
 * Returns a global element Root with an anonymous complex type
 * @param {string} content the content of the complex type
 * @returns {string} the schema element
 */
function root(content) {
  return `<xsd:element name="Root"><xsd:complexType>${content}</xsd:complexType></xsd:element>`;
}

/**
 * Returns a global element Extend that extends Base with a sequence
 * @param {string} content the content of the extension's sequence
 * @returns {string} the schema components
 */
function extend(content) {
  return BASE + '<xsd:element name="Extend"><xsd:complexType><xsd:complexContent><xsd:extension base="tns:Base">' +
    `<xsd:sequence>${content}</xsd:sequence></xsd:extension></xsd:complexContent></xsd:complexType></xsd:element>`;
}

/**
 * Returns string elements
 * @param {...string} names the element names
 * @returns {string} the schema elements
 */
function strings(...names) {
  return names.map((name) => { return `<xsd:element name="${name}" type="xsd:string"/>`; }).join('');
}

/**
 * Returns the repro with another content for the complex type of Order
 * @param {string} content the content of the complex type
 * @returns {string} the WSDL text
 */
function orderWith(content) {
  return readRepro('i5.wsdl').replace(/(<xsd:element name="Order">\s*<xsd:complexType>)[\s\S]*?(<\/xsd:complexType>)/,
    `$1${content}$2`);
}

/**
 * Removes the indentation between tags
 * @param {string} xml the XML text
 * @returns {string} the compact text
 */
function compact(xml) {
  return String(xml).replace(/>\s+</g, '><').trim();
}

/**
 * Converts a WSDL and returns the Body content of one request
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @param {string} name the request name
 * @returns {Promise<string>} the Body content, as written
 */
async function convertBody(content, requestType, name = 'Root') {
  const { result } = await convertWsdl(content, { requestType }),
    request = getRequests(getCollection(result)).find((item) => { return item.name === name; });
  return getBodyContent(getRequestBody(request));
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

describe('Generation fix 5: a wildcard inside a choice is left out of the samples', function() {

  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes the real branch of a choice with a wildcard (repro)', async function() {
        const body = await convertBody(readRepro('i5.wsdl'), requestType, 'Place');
        expect(compact(body)).to.equal(`<tns:Order xmlns:tns="urn:o">${STRING('id')}${STRING('a')}</tns:Order>`);
        expect(body).to.not.include('<error>');
        expect(body).to.not.include('could not be found');
      });

      it('does not affect an operation without a wildcard (repro)', async function() {
        expect(compact(await convertBody(readRepro('i5.wsdl'), requestType, 'Ping')))
          .to.equal(`<tns:Ping xmlns:tns="urn:o">${STRING('id')}</tns:Ping>`);
      });

      it('writes no placeholder in any request or example body (repro)', async function() {
        const { result } = await convertWsdl(readRepro('i5.wsdl'), { requestType });
        getAllBodies(getCollection(result)).forEach((body) => {
          expect(body).to.not.include('could not be found');
          expect(body).to.not.include('<!--');
        });
      });

      it('does not log any console error (repro and wildcard-only choices)', async function() {
        const wsdls = [
            readRepro('i5.wsdl'),
            orderWith('<xsd:choice><xsd:any processContents="skip"/></xsd:choice>'),
            orderWith(`<xsd:sequence>${strings('id')}<xsd:choice minOccurs="0" maxOccurs="unbounded">${WILDCARD}` +
              '</xsd:choice></xsd:sequence>')
          ],
          runs = await Promise.all(wsdls.map((wsdl) => {
            return convertRecordingConsoleErrors(wsdl, { requestType });
          }));
        runs.forEach(({ consoleErrors }) => {
          expect(consoleErrors).to.deep.equal([]);
        });
      });

      it('writes the real branch when the wildcard is the first branch', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice>${WILDCARD}${strings('a', 'b')}</xsd:choice>`)),
          requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}</tns:Root>`);
      });

      it('writes the real branch when the first branch is a choice of only a wildcard', async function() {
        const body = await convertBody(orderWith(`<xsd:choice><xsd:choice>${WILDCARD}</xsd:choice>${strings('a')}` +
          '</xsd:choice>'), requestType, 'Place');
        expect(compact(body)).to.equal(`<tns:Order xmlns:tns="urn:o">${STRING('a')}</tns:Order>`);
      });

      it('writes the real branch when the first branch is a repeated choice of only a wildcard', async function() {
        const body = await convertBody(orderWith(`<xsd:choice><xsd:choice maxOccurs="unbounded">${WILDCARD}` +
          `</xsd:choice>${strings('a')}</xsd:choice>`), requestType, 'Place');
        expect(compact(body)).to.equal(`<tns:Order xmlns:tns="urn:o">${STRING('a')}</tns:Order>`);
      });

      it('writes the real branch when the first branch is a sequence of only a wildcard', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice><xsd:sequence>${WILDCARD}</xsd:sequence>` +
          `${strings('a')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}</tns:Root>`);
      });

      it('writes the real branch when the first branch nests a choice of only a wildcard', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice><xsd:choice><xsd:choice>${WILDCARD}</xsd:choice>` +
          `</xsd:choice><xsd:choice>${WILDCARD}</xsd:choice>${strings('a')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}</tns:Root>`);
      });

      it('writes the real branch when the first branch is a sequence of a choice of only a wildcard', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice><xsd:sequence><xsd:choice>${WILDCARD}` +
          `</xsd:choice></xsd:sequence>${strings('a')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}</tns:Root>`);
      });

      it('writes the real branch when the first branch is a sequence of a sequence of only a wildcard',
        async function() {
          const body = await convertBody(buildWsdl(root(`<xsd:choice><xsd:sequence><xsd:sequence>${WILDCARD}` +
            `</xsd:sequence></xsd:sequence>${strings('a')}</xsd:choice>`)), requestType);
          expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}</tns:Root>`);
        });

      it('keeps the sibling and the real branch when a wildcard-only branch nests a choice', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('id')}<xsd:choice><xsd:sequence>` +
          `<xsd:choice>${WILDCARD}</xsd:choice></xsd:sequence>${strings('a')}</xsd:choice></xsd:sequence>`)),
        requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('id')}${STRING('a')}</tns:Root>`);
      });

      it('writes an empty parent for a choice whose only branch is a choice of only a wildcard', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice><xsd:choice>${WILDCARD}</xsd:choice>` +
          '</xsd:choice>')), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex"/>');
      });

      it('writes a wildcard with maxOccurs in a choice as nothing', async function() {
        const body = await convertBody(orderWith(`<xsd:sequence>${strings('id')}<xsd:choice>${strings('a')}` +
          '<xsd:any processContents="lax" maxOccurs="unbounded"/></xsd:choice></xsd:sequence>'), requestType, 'Place');
        expect(compact(body)).to.equal(`<tns:Order xmlns:tns="urn:o">${STRING('id')}${STRING('a')}</tns:Order>`);
      });

      it('keeps the other content of the parent of a wildcard-only repeated optional choice', async function() {
        const body = await convertBody(orderWith(`<xsd:sequence>${strings('id')}` +
          `<xsd:choice minOccurs="0" maxOccurs="unbounded">${WILDCARD}</xsd:choice></xsd:sequence>`), requestType,
        'Place');
        expect(compact(body)).to.equal(`<tns:Order xmlns:tns="urn:o">${STRING('id')}</tns:Order>`);
      });

      it('writes an empty parent for a choice whose only branch is a wildcard', async function() {
        const body = await convertBody(orderWith('<xsd:choice><xsd:any processContents="skip"/></xsd:choice>'),
          requestType, 'Place');
        expect(compact(body)).to.equal('<tns:Order xmlns:tns="urn:o"/>');
      });

      it('writes nothing for a wildcard-only choice with minOccurs="3", whatever its maxOccurs', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('id')}` +
          `<xsd:choice minOccurs="3" maxOccurs="unbounded">${WILDCARD}</xsd:choice>${strings('z')}</xsd:sequence>`)),
        requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('id')}${STRING('z')}</tns:Root>`);
      });

      it('repeats the only real branch of a repeated choice: a a', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}<xsd:any/>` +
          '</xsd:choice>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('a')}</tns:Root>`);
      });

      it('cycles through the real branches of a repeated choice only: a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}<xsd:any/>` +
          `${strings('b')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('cycles through the real branches when the wildcard is the first branch: a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${WILDCARD}` +
          `${strings('a', 'b')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('keeps the schema order of mixed branches next to a wildcard: a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}<xsd:any/>` +
          `<xsd:sequence>${strings('b')}</xsd:sequence>${strings('c')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('skips a choice of only a wildcard in a repeated choice and keeps the schema order: a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}` +
          `<xsd:choice>${WILDCARD}</xsd:choice><xsd:sequence>${strings('b')}</xsd:sequence><xsd:choice>` +
          `${strings('c')}</xsd:choice></xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('leaves out a wildcard of a sequence branch of a repeated choice: a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}` +
          `<xsd:sequence>${strings('b')}<xsd:any/></xsd:sequence>${strings('c')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('writes a choice with a wildcard in a sequence before siblings as the choice without it', async function() {
        const withWildcard = await convertBody(buildWsdl(root(`<xsd:sequence><xsd:choice>${strings('a')}` +
            `${WILDCARD}</xsd:choice>${strings('x', 'y')}</xsd:sequence>`)), requestType),
          withoutWildcard = await convertBody(buildWsdl(root(`<xsd:sequence><xsd:choice>${strings('a')}` +
            `</xsd:choice>${strings('x', 'y')}</xsd:sequence>`)), requestType);
        expect(withWildcard).to.equal(withoutWildcard);
        [STRING('a'), STRING('x'), STRING('y')].forEach((field) => { expect(withWildcard).to.include(field); });
      });

      it('writes the real branch of a choice with a wildcard inside an extension', async function() {
        const body = await convertBody(buildWsdl(extend(`<xsd:choice>${strings('email')}${WILDCARD}</xsd:choice>`),
          ['Extend']), requestType, 'Extend');
        expect(compact(body)).to.equal(`<tns:Extend xmlns:tns="urn:ex">${STRING('userId')}${STRING('email')}` +
          '</tns:Extend>');
      });

      it('keeps the base content of an extension whose choice has only a wildcard', async function() {
        const body = await convertBody(buildWsdl(extend(`<xsd:choice>${WILDCARD}</xsd:choice>`), ['Extend']),
          requestType, 'Extend');
        expect(compact(body)).to.equal(`<tns:Extend xmlns:tns="urn:ex">${STRING('userId')}</tns:Extend>`);
      });

      it('leaves out a wildcard of a choice when XML Schema is the default namespace', async function() {
        const body = await convertBody(readRepro('i5-xsdDefaultNamespace.wsdl'), requestType, 'Place');
        expect(compact(body)).to.equal('<Order xmlns="urn:o"><id>string</id><a>string</a></Order>');
      });

      it('keeps the attributes of a type with anyAttribute and a wildcard in a choice', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('id')}<xsd:choice>${strings('a')}` +
          `${WILDCARD}</xsd:choice></xsd:sequence><xsd:attribute name="lang" type="xsd:string"/>` +
          '<xsd:anyAttribute processContents="lax"/>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex" lang="string">${STRING('id')}${STRING('a')}` +
          '</tns:Root>');
      });

      it('writes a wildcard directly in a sequence as before: as nothing', async function() {
        const sequence = (wildcard) => {
            return buildWsdl(root(`<xsd:sequence>${strings('id')}${wildcard}</xsd:sequence>`));
          },
          { result } = await convertWsdl(sequence('<xsd:any processContents="lax" minOccurs="0" ' +
            'maxOccurs="unbounded"/>'), { requestType }),
          { result: plain } = await convertWsdl(sequence(''), { requestType });
        expect(getAllBodies(getCollection(result))).to.deep.equal(getAllBodies(getCollection(plain)));
        expect(compact(await convertBody(sequence(WILDCARD), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('id')}</tns:Root>`);
      });
    });
  });

  it('reports no warning for the repro and the wildcard-only choices (SOAP)', async function() {
    const wsdls = [
        readRepro('i5.wsdl'),
        readRepro('i5-xsdDefaultNamespace.wsdl'),
        orderWith('<xsd:choice><xsd:any processContents="skip"/></xsd:choice>'),
        orderWith(`<xsd:sequence>${strings('id')}<xsd:choice minOccurs="0" maxOccurs="unbounded">${WILDCARD}` +
          '</xsd:choice></xsd:sequence>'),
        orderWith(`<xsd:choice><xsd:choice>${WILDCARD}</xsd:choice>${strings('a')}</xsd:choice>`),
        orderWith(`<xsd:choice><xsd:sequence><xsd:choice>${WILDCARD}</xsd:choice></xsd:sequence>${strings('a')}` +
          '</xsd:choice>'),
        orderWith(`<xsd:choice><xsd:sequence><xsd:sequence>${WILDCARD}</xsd:sequence></xsd:sequence>` +
          `${strings('a')}</xsd:choice>`)
      ],
      results = await Promise.all(wsdls.map((wsdl) => { return convertWsdl(wsdl); }));
    results.forEach(({ result }) => {
      expect(result.warnings).to.deep.equal([]);
    });
  });
});

describe('Generation fix 5: getSchemaWithoutWildcards', function() {
  const parse = (schema) => { return new XMLParser().parseToObject(schema); },
    prefixed = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:ex">' +
      '<xsd:element name="Order"><xsd:complexType><xsd:sequence><xsd:element name="id" type="xsd:string"/>' +
      '<xsd:choice><xsd:element name="a" type="xsd:string"/><xsd:any namespace="##other"/></xsd:choice>' +
      '</xsd:sequence><xsd:anyAttribute processContents="lax"/></xsd:complexType></xsd:element>' +
      '<xsd:element name="Ping"><xsd:complexType><xsd:sequence><xsd:element name="id" type="xsd:string"/>' +
      '</xsd:sequence></xsd:complexType></xsd:element></xsd:schema>';

  it('removes the wildcards from the copy and keeps the input unchanged', function() {
    const schemaTag = parse(prefixed)['xsd:schema'],
      before = JSON.stringify(schemaTag),
      copy = new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, 'xsd:'),
      orderType = copy['xsd:element'][0]['xsd:complexType'];
    expect(orderType['xsd:sequence']['xsd:choice']).to.deep.equal({
      'xsd:element': { '@_name': 'a', '@_type': 'xsd:string' }
    });
    expect(orderType['xsd:anyAttribute']).to.deep.equal({ '@_processContents': 'lax' });
    expect(JSON.stringify(schemaTag)).to.equal(before);
  });

  it('copies only the nodes that hold a wildcard and maps each copy to its parsed node', function() {
    const schemaTag = parse(prefixed)['xsd:schema'],
      parsedNodes = new WeakMap(),
      copy = new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, 'xsd:', parsedNodes),
      getChoice = (tag) => { return tag['xsd:element'][0]['xsd:complexType']['xsd:sequence']['xsd:choice']; },
      choice = getChoice(copy);
    expect(copy['xsd:element'][1]).to.equal(schemaTag['xsd:element'][1]);
    expect(choice['xsd:element']).to.equal(getChoice(schemaTag)['xsd:element']);
    expect(parsedNodes.get(choice)).to.equal(getChoice(schemaTag));
    expect(parsedNodes.get(copy)).to.equal(schemaTag);
  });

  it('returns the schema tag itself when it has no wildcard', function() {
    const schemaTag = parse(prefixed.replace('<xsd:any namespace="##other"/>', ''))['xsd:schema'];
    expect(new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, 'xsd:')).to.equal(schemaTag);
  });

  it('leaves out a choice branch that held only wildcards and keeps one that was empty already', function() {
    const schemaTag = parse('<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="R">' +
        '<xsd:complexType><xsd:choice><xsd:choice><xsd:any/></xsd:choice><xsd:sequence minOccurs="0"><xsd:any/>' +
        '</xsd:sequence><xsd:choice/><xsd:element name="a"/></xsd:choice></xsd:complexType></xsd:element>' +
        '</xsd:schema>')['xsd:schema'],
      copy = new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, 'xsd:');
    expect(copy['xsd:element']['xsd:complexType']).to.deep.equal({
      'xsd:choice': { 'xsd:choice': '', 'xsd:element': { '@_name': 'a' } }
    });
  });

  it('leaves out a choice branch that holds only emptied particles, but not an emptied choice of a sequence',
    function() {
      const schemaTag = parse('<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema"><xsd:element name="R">' +
          '<xsd:complexType><xsd:sequence><xsd:element name="id"/><xsd:choice><xsd:sequence><xsd:choice><xsd:any/>' +
          '</xsd:choice><xsd:sequence><xsd:any/></xsd:sequence></xsd:sequence><xsd:element name="a"/></xsd:choice>' +
          '<xsd:choice><xsd:any/></xsd:choice></xsd:sequence></xsd:complexType></xsd:element></xsd:schema>')[
          'xsd:schema'],
        copy = new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, 'xsd:');
      expect(copy['xsd:element']['xsd:complexType']).to.deep.equal({
        'xsd:sequence': {
          'xsd:element': { '@_name': 'id' },
          'xsd:choice': [{ 'xsd:element': { '@_name': 'a' } }, {}]
        }
      });
    });

  it('matches the unprefixed key when XML Schema is the default namespace', function() {
    const schemaTag = parse('<schema xmlns="http://www.w3.org/2001/XMLSchema"><element name="R"><complexType>' +
        '<choice><any/><element name="a"/></choice><anyAttribute/></complexType></element></schema>').schema,
      copy = new SchemaBuilderXSD().getSchemaWithoutWildcards(schemaTag, '');
    expect(copy.element.complexType).to.deep.equal({ choice: { element: { '@_name': 'a' } }, anyAttribute: '' });
  });
});
