const expect = require('chai').expect,
  { XMLParser, ORDERED_CHILDREN, getChildTagOrder } = require('../../../lib/XMLParser'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  XMLBuilder = require('fast-xml-builder').default,
  {
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    buildWsdl,
    getBodyContent
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  STRING = (name) => { return `<tns:${name}>string</tns:${name}>`; },
  SET_TAGS = '<xsd:element name="SetTags"><xsd:complexType><xsd:sequence maxOccurs="unbounded">' +
    '<xsd:element name="key" type="xsd:string"/><xsd:element name="value" type="xsd:string"/>' +
    '</xsd:sequence></xsd:complexType></xsd:element>',
  UPDATE_CART = '<xsd:element name="UpdateCart"><xsd:complexType><xsd:choice maxOccurs="unbounded">' +
    '<xsd:element name="add" type="xsd:string"/><xsd:element name="remove" type="xsd:string"/>' +
    '</xsd:choice></xsd:complexType></xsd:element>';

/**
 * Returns a global element Root with an anonymous complex type
 * @param {string} content the content of the complex type
 * @returns {string} the schema element
 */
function root(content) {
  return `<xsd:element name="Root"><xsd:complexType>${content}</xsd:complexType></xsd:element>`;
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
 * Removes the indentation between tags
 * @param {string} xml the XML text
 * @returns {string} the compact text
 */
function compact(xml) {
  return String(xml).replace(/>\s+</g, '><').trim();
}

/**
 * Returns the request with the given name
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @returns {object} the request
 */
function getRequest(result, name) {
  return getRequests(getCollection(result)).find((request) => { return request.name === name; });
}

/**
 * Converts a WSDL and returns the Body content of one request
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @param {string} name the request name
 * @returns {Promise<string>} the Body content, as written
 */
async function convertBody(content, requestType, name = 'Root') {
  const { result } = await convertWsdl(content, { requestType });
  return getBodyContent(getRequestBody(getRequest(result, name)));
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

describe('Generation fix 4: repeated sequences and choices are written max(2, minOccurs) times', function() {

  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes the repeated sequence of a named type in order, twice (repro)', async function() {
        const body = await convertBody(readRepro('i4.wsdl'), requestType, 'SetPairs');
        expect(compact(body)).to.equal('<tns:SetPairs xmlns:tns="urn:o">' +
          STRING('key') + STRING('value') + STRING('key') + STRING('value') + '</tns:SetPairs>');
        expect(body).to.not.include('<error>');
        expect(body).to.not.include('could not be found');
      });

      it('does not affect an operation that does not use the repeated type (repro)', async function() {
        const body = await convertBody(readRepro('i4.wsdl'), requestType, 'Ping');
        expect(body).to.include('<tns:id>string</tns:id>');
        expect(body).to.not.include('<error>');
        expect(body).to.not.include('could not be found');
      });

      it('writes the decision target for a repeated sequence', async function() {
        expect(await convertBody(buildWsdl(SET_TAGS, ['SetTags']), requestType, 'SetTags')).to.equal([
          '    <tns:SetTags xmlns:tns="urn:ex">',
          '      <tns:key>string</tns:key>',
          '      <tns:value>string</tns:value>',
          '      <tns:key>string</tns:key>',
          '      <tns:value>string</tns:value>',
          '    </tns:SetTags>'
        ].join('\n'));
      });

      it('writes the decision target for a repeated choice: copy k shows branch k', async function() {
        expect(await convertBody(buildWsdl(UPDATE_CART, ['UpdateCart']), requestType, 'UpdateCart')).to.equal([
          '    <tns:UpdateCart xmlns:tns="urn:ex">',
          '      <tns:add>string</tns:add>',
          '      <tns:remove>string</tns:remove>',
          '    </tns:UpdateCart>'
        ].join('\n'));
      });

      it('does not log the xsd2jsonschema sequence or choice array errors', async function() {
        const { consoleErrors } = await convertRecordingConsoleErrors(readRepro('i4.wsdl'), { requestType }),
          { consoleErrors: choiceErrors } = await convertRecordingConsoleErrors(buildWsdl(UPDATE_CART,
            ['UpdateCart']), { requestType }),
          messages = consoleErrors.concat(choiceErrors).map((args) => {
            return args.map((arg) => { return arg && arg.message ? arg.message : String(arg); }).join(' ');
          });
        expect(messages.filter((message) => {
          return message.includes('sequence arrays need to be implemented') ||
            message.includes('choice array needs to be implemented');
        })).to.deep.equal([]);
      });

      it('writes minOccurs copies of a repeated sequence when minOccurs is above 2', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence minOccurs="3" maxOccurs="unbounded">${
          strings('k', 'v')}</xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          (STRING('k') + STRING('v')).repeat(3) + '</tns:Root>');
      });

      it('multiplies nested repeats: 2 x 2 inner copies', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:sequence maxOccurs="unbounded"><xsd:element name="row">' +
          `<xsd:complexType><xsd:sequence maxOccurs="2">${strings('cell')}</xsd:sequence></xsd:complexType>` +
          '</xsd:element></xsd:sequence>')), requestType),
          row = `<tns:row>${STRING('cell')}${STRING('cell')}</tns:row>`;
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${row}${row}</tns:Root>`);
      });

      it('writes a sequence with maxOccurs="1" once, as one without maxOccurs', async function() {
        const once = await convertBody(buildWsdl(root(`<xsd:sequence maxOccurs="1">${strings('k', 'v')}` +
            '</xsd:sequence>')), requestType),
          plain = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('k', 'v')}</xsd:sequence>`)),
            requestType);
        expect(once).to.equal(plain);
        expect(compact(once)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('k')}${STRING('v')}</tns:Root>`);
      });

      it('repeats the only branch of a one-branch choice', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a')}` +
          '</xsd:choice>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('a')}</tns:Root>`);
      });

      it('shows the first two branches of a three-branch choice', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:choice maxOccurs="unbounded">${strings('a', 'b', 'c')}` +
          '</xsd:choice>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('cycles through the branches of a choice with minOccurs="3"', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice minOccurs="3" maxOccurs="unbounded">' +
          `${strings('a', 'b')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
          '</tns:Root>');
      });

      it('repeats a sequence that holds a repeated choice: k a b k a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence maxOccurs="unbounded">${strings('k')}` +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'b')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          (STRING('k') + STRING('a') + STRING('b')).repeat(2) + '</tns:Root>');
      });

      it('writes two repeated choices of one parent each with their own branches', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:sequence>' +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'b')}</xsd:choice>` +
          `<xsd:choice maxOccurs="unbounded">${strings('c', 'd')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('c') +
          STRING('d') + '</tns:Root>');
      });

      it('cycles through choice branches that are sequences', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice maxOccurs="unbounded">' +
          `<xsd:sequence>${strings('a1', 'a2')}</xsd:sequence>${strings('b')}</xsd:choice>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a1') + STRING('a2') + STRING('b') +
          '</tns:Root>');
      });

      it('cycles through element and sequence branches in schema order', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice maxOccurs="unbounded">' +
          `${strings('a')}<xsd:sequence>${strings('s1', 's2')}</xsd:sequence>${strings('c')}</xsd:choice>`)),
        requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('s1') + STRING('s2') +
          '</tns:Root>');
      });

      it('writes again in branch k an element an earlier branch shares: a b a c', async function() {
        const branches = `<xsd:choice maxOccurs="unbounded"><xsd:sequence>${strings('a', 'b')}</xsd:sequence>` +
            `<xsd:sequence>${strings('a', 'c')}</xsd:sequence></xsd:choice>`,
          target = '<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') + STRING('c') +
            '</tns:Root>';
        expect(compact(await convertBody(buildWsdl(root(branches)), requestType))).to.equal(target);
        // As the first branch of a choice its leaves bind in a later pass, which must keep the shared element.
        expect(compact(await convertBody(buildWsdl(root(`<xsd:choice>${branches}${strings('d')}</xsd:choice>`)),
          requestType))).to.equal(target);
      });

      it('writes a shared element again in branch k when the plan is the plain child order: a b a', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice maxOccurs="unbounded">' +
          `<xsd:sequence>${strings('a', 'b')}</xsd:sequence><xsd:choice>${strings('a', 'c')}</xsd:choice>` +
          '</xsd:choice>')), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
          '</tns:Root>');
      });

      it('writes a choice branch whose element a sibling before the choice shares: a a b', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('a')}` +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'b')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('a') + STRING('b') +
          '</tns:Root>');
      });

      it('keeps a required element after a repeated choice that shares it: a b a c a', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:sequence><xsd:choice maxOccurs="unbounded">' +
          `<xsd:sequence>${strings('a', 'b')}</xsd:sequence><xsd:sequence>${strings('a', 'c')}</xsd:sequence>` +
          `</xsd:choice>${strings('a')}</xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
          STRING('c') + STRING('a') + '</tns:Root>');
      });

      it('keeps a sibling between an element and a repeated choice that shares it: a b a c', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('a', 'b')}` +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'c')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
          STRING('c') + '</tns:Root>');
      });

      it('keeps a sibling between an element and a repeated choice that shares it last: a b c a', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('a', 'b')}` +
          `<xsd:choice maxOccurs="unbounded">${strings('c', 'a')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('c') +
          STRING('a') + '</tns:Root>');
      });

      it('writes a repeated choice whose branches all share earlier siblings after them: a c a c', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('a', 'c')}` +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'c')}</xsd:choice></xsd:sequence>`)), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('c') + STRING('a') +
          STRING('c') + '</tns:Root>');
      });

      it('repeats a sequence whose element an earlier sibling shares, in order: a b a b a', async function() {
        const body = await convertBody(buildWsdl(root(`<xsd:sequence>${strings('a')}` +
          `<xsd:sequence minOccurs="0" maxOccurs="2">${strings('b', 'a')}</xsd:sequence></xsd:sequence>`)),
        requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
          STRING('b') + STRING('a') + '</tns:Root>');
      });

      it('writes a repeated choice that is the first branch of a choice', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice>' +
          `<xsd:choice maxOccurs="unbounded">${strings('a', 'b')}</xsd:choice>${strings('c')}</xsd:choice>`)),
        requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a')}${STRING('b')}</tns:Root>`);
      });

      it('writes a repeated group ref twice (in the group wrapper the converter already writes)', async function() {
        const body = await convertBody(buildWsdl(`<xsd:group name="KV"><xsd:sequence>${strings('key', 'value')}` +
          `</xsd:sequence></xsd:group>${root(`<xsd:sequence>${strings('id')}` +
          '<xsd:group ref="tns:KV" maxOccurs="unbounded"/></xsd:sequence>')}`), requestType),
          group = `<tns:KV>${STRING('key')}${STRING('value')}</tns:KV>`;
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('id')}${group}${group}</tns:Root>`);
      });

      it('repeats in the response example, the fault detail, a header and an rpc type= part', async function() {
        const { result } = await convertWsdl(readRepro('i4-contexts.wsdl'), { requestType }),
          setTags = getRequest(result, 'SetTags'),
          examples = getExamples(setTags),
          response = examples.find((example) => { return example.statusCode === 200; }),
          fault = examples.find((example) => { return example.statusCode === 500; }),
          header = getRequestBody(setTags).split('<soap:Body>')[0],
          rpcBody = getBodyContent(getRequestBody(getRequest(result, 'SetPairs')));
        expect(compact(getBodyContent(response.body))).to.equal('<tns:SetTagsResponse xmlns:tns="urn:ex">' +
          STRING('added') + STRING('skipped') + '</tns:SetTagsResponse>');
        // Only SOAP mode wraps the fault element in soap:Fault/detail.
        expect(compact(fault.body)).to.include('<tns:TagFault xmlns:tns="urn:ex">' + STRING('reason') +
          STRING('reason') + '</tns:TagFault>');
        expect(compact(header)).to.include('<soap:Header><tns:Session xmlns:tns="urn:ex">' + STRING('token') +
          STRING('token') + '</tns:Session></soap:Header>');
        expect(compact(rpcBody)).to.include(STRING('key') + STRING('value') + STRING('key') + STRING('value'));
      });
    });
  });

  it('reports no warning for the repro (SOAP)', async function() {
    const { result } = await convertWsdl(readRepro('i4.wsdl'));
    expect(result.warnings).to.deep.equal([]);
  });

  it('reports no warning for a repeated choice (SOAP)', async function() {
    const { result } = await convertWsdl(buildWsdl(UPDATE_CART, ['UpdateCart']));
    expect(result.warnings).to.deep.equal([]);
  });

  it('cycles through mixed branches in schema order also for a WSDL given as a string (SOAP)', async function() {
    const data = buildWsdl(root('<xsd:choice maxOccurs="unbounded">' +
        `${strings('a')}<xsd:sequence>${strings('s1', 's2')}</xsd:sequence>${strings('c')}</xsd:choice>`)),
      result = await new Promise((resolve, reject) => {
        new SchemaPack({ type: 'string', data }, { requestType: 'SOAP' }).convert((error, converted) => {
          return error ? reject(error) : resolve(converted);
        });
      });
    expect(compact(getBodyContent(getRequestBody(getRequest(result, 'Root'))))).to.equal(
      '<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('s1') + STRING('s2') + '</tns:Root>');
  });
});

describe('Generation fix 4: getChildTagOrder', function() {

  it('returns the tags of a parsed node\'s children in document order', function() {
    const parsed = new XMLParser().parseToObject('<r a="1"><e n="a"/><s><e n="s1"/></s>text<e n="c"/></r>');
    expect(parsed.r.e).to.deep.equal([{ '@_n': 'a' }, { '@_n': 'c' }]);
    expect(getChildTagOrder(parsed, parsed.r)).to.deep.equal(['e', 's', 'e']);
    expect(getChildTagOrder(parsed, parsed.r.s)).to.deep.equal(['e']);
  });

  it('returns undefined for a node of another document or an object it did not parse', function() {
    const xmlParser = new XMLParser(),
      parsed = xmlParser.parseToObject('<r><e/><s/></r>'),
      other = xmlParser.parseToObject('<r><e/><s/></r>');
    expect(getChildTagOrder(parsed, other.r)).to.equal(undefined);
    expect(getChildTagOrder({ r: {} }, { r: {} }.r)).to.equal(undefined);
  });
});

describe('Generation fix 4: XMLParser writes children in the order of ORDERED_CHILDREN', function() {

  it('fast-xml-builder still has the j2x method the ordered builder overrides', function() {
    expect(XMLBuilder.prototype.j2x).to.be.a('function');
  });

  it('interleaves the ordered children after the attributes, at the indentation of plain children', function() {
    const content = { '@_no': '1' };
    content[ORDERED_CHILDREN] = [{ k: 'a' }, { v: { x: '1' } }, { k: 'c' }];
    expect(new XMLParser().parseObjectToXML({ root: { list: content, note: 'n' } })).to.equal([
      '<root>',
      '  <list no="1">',
      '    <k>a</k>',
      '    <v>',
      '      <x>1</x>',
      '    </v>',
      '    <k>c</k>',
      '  </list>',
      '  <note>n</note>',
      '</root>',
      ''
    ].join('\n'));
  });

  it('writes an object without ORDERED_CHILDREN exactly as fast-xml-builder does', function() {
    const xmlParser = new XMLParser(),
      object = { root: { '@_a': 'x', list: { k: ['a', 'c'], v: 'b' }, empty: {}, text: 'x <none>' } };
    expect(xmlParser.parseObjectToXML(object)).to.equal(new XMLBuilder(xmlParser.parserOptions).build(object));
  });

  it('leaves text such as <none> unescaped inside ordered content, as in plain content', function() {
    const xmlParser = new XMLParser(),
      ordered = {};
    ordered[ORDERED_CHILDREN] = [{ k: 'a' }, { text: 'x <none>' }];
    expect(xmlParser.parseObjectToXML({ root: ordered })).to.equal(xmlParser.parseObjectToXML({
      root: { k: 'a', text: 'x <none>' }
    }));
  });

  it('keeps ORDERED_CHILDREN through an object spread and out of JSON', function() {
    const ordered = { '@_a': 'x' };
    ordered[ORDERED_CHILDREN] = [{ k: 'a' }];
    expect({ ...ordered }[ORDERED_CHILDREN]).to.equal(ordered[ORDERED_CHILDREN]);
    expect(JSON.stringify(ordered)).to.equal('{"@_a":"x"}');
  });
});
