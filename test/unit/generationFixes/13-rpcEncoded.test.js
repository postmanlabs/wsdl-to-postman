const expect = require('chai').expect,
  libxmljs = require('libxmljs2'),
  fs = require('fs'),
  path = require('path'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { SOAPBody } = require('../../../lib/utils/SOAPBody'),
  { XMLParser } = require('../../../lib/XMLParser'),
  {
    CORPUS_DIR,
    REPROS_DIR,
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllBodies,
    getBodyContent,
    isWellFormed,
    isNamespaceWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  SOAP_ENCODING = 'http://schemas.xmlsoap.org/soap/encoding/',
  // What every encoded wrapper declares after its own namespace (Postman decision of issues 13 and 21).
  ENCODING = `soap:encodingStyle="${SOAP_ENCODING}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
    `xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soapenc="${SOAP_ENCODING}"`,
  STRING_ITEMS = [
    '        <item xsi:type="xsd:string">string</item>',
    '        <item xsi:type="xsd:string">string</item>'
  ];

/**
 * Returns the requests of a conversion with the given name
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @returns {Array} the requests
 */
function getNamedRequests(result, name) {
  return getRequests(getCollection(result)).filter((request) => { return request.name === name; });
}

/**
 * Returns the Body content of the request, and of the first example, of the first request with a name
 * @param {object} result the conversion result
 * @param {string} name the request name
 * @returns {object} { request, response }
 */
function getBodies(result, name) {
  const request = getNamedRequests(result, name)[0],
    examples = getExamples(request);
  return {
    request: getBodyContent(getRequestBody(request)),
    response: examples.length > 0 ? getBodyContent(examples[0].body) : undefined
  };
}

/**
 * Compares a generated body with the expected one; the HTTP output samples random numbers
 * @param {string} actual the generated text
 * @param {Array} expected the expected lines
 * @param {string} requestType SOAP or HTTP
 * @returns {undefined} nothing
 */
function expectBody(actual, expected, requestType) {
  const numbers = (text) => { return requestType === 'HTTP' ? text.replace(/>-?\d+(\.\d+)?</g, '>N<') : text; };
  expect(numbers(actual)).to.equal(numbers(expected.join('\n')));
}

/**
 * Validates v2.1 requests against a WSDL
 * @param {string} content the WSDL text
 * @param {Array} items the requests
 * @param {object} options validation options
 * @returns {Promise<object>} the validation result
 */
function validateItems(content, items, options = {}) {
  return new Promise((resolve, reject) => {
    new SchemaPack({ type: 'string', data: content }, { requestType: 'HTTP', ...options }).validateTransaction(items,
      (error, validation) => { return error ? reject(error) : resolve(validation); });
  });
}

/**
 * Validates a request body in place of the one generated for an operation
 * @param {string} content the WSDL text
 * @param {string} name the operation name
 * @param {Function} edit returns the body to validate from the generated one
 * @param {object} options validation options
 * @returns {Promise<object>} { endpoint, generated }: the validated endpoint and the generated body
 */
async function validateEditedBody(content, name, edit, options = {}) {
  const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
    request = getRequests(getCollection(result)).find((item) => { return item.name === name; }),
    generated = request.request.body.raw,
    edited = { ...request, response: [], request: { ...request.request, body: { ...request.request.body,
      raw: edit(generated) } } };
  return { endpoint: (await validateItems(content, [edited], options)).requests[request.id].endpoints[0],
    generated };
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests against it, as a v2.1 collection is validated
 * @param {string} content the WSDL text
 * @returns {Promise<object>} { items, result }: the generated requests and the validation result
 */
async function validateGenerated(content) {
  const { result } = await convertWsdl(content, { requestType: 'HTTP' }),
    items = getRequests(getCollection(result));
  return { items, result: await validateItems(content, items) };
}

/**
 * Returns, for every element of a body with soapenc:arrayType, the size it declares and the members it holds
 * @param {string} envelope the envelope text
 * @returns {Array} [{ declared, members }]
 */
function getArraySizes(envelope) {
  return libxmljs.parseXml(envelope).find('//*[@*[local-name()="arrayType"]]').map((array) => {
    const value = array.attr('arrayType').value(),
      size = (/\[([\d,]+)\]$/).exec(value)[1].split(',').map(Number);
    return { value, declared: size.reduce((product, length) => { return product * length; }, 1),
      members: array.childNodes().filter((node) => { return node.type() === 'element'; }).length };
  });
}

describe('Issue 13: SOAP-encoded arrays', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes the members of a string array with soapenc:arrayType and no <@ element (i13)', async function() {
        const { result } = await convertWsdl(readRepro('i13.wsdl'), { requestType }),
          body = getBodies(result, 'Echo').request;
        expectBody(body, [
          `    <rpc:Echo xmlns:rpc="urn:o" ${ENCODING}>`,
          '      <names xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
          ...STRING_ITEMS,
          '      </names>',
          '    </rpc:Echo>'
        ], requestType);
        expect(body).to.not.include('<@');
      });

      it('writes an array of structs as <item> members holding the struct\'s fields (i13-structItem)',
        async function() {
          const { result } = await convertWsdl(readRepro('i13-structItem.wsdl'), { requestType }),
            { request, response } = getBodies(result, 'Echo'),
            items = [
              '        <item xsi:type="tns:Pt">',
              '          <x xsi:type="xsd:int">100</x>',
              '        </item>'
            ];
          expectBody(request, [
            `    <rpc:Echo xmlns:rpc="urn:o:rpc" ${ENCODING} xmlns:tns="urn:o">`,
            '      <points xsi:type="soapenc:Array" soapenc:arrayType="tns:Pt[2]">',
            ...items,
            ...items,
            '      </points>',
            '    </rpc:Echo>'
          ], requestType);
          expectBody(response, [
            `    <rpc:EchoResponse xmlns:rpc="urn:o:rpc" ${ENCODING} xmlns:tns="urn:o">`,
            '      <return xsi:type="soapenc:Array" soapenc:arrayType="tns:Pt[2]">',
            ...items,
            ...items,
            '      </return>',
            '    </rpc:EchoResponse>'
          ], requestType);
        });

      it('converts both schemas when the soapenc prefix is declared on the restriction (i13-localPrefix)',
        async function() {
          const errors = [],
            consoleError = console.error;
          let result;
          console.error = (...args) => { errors.push(args); };
          try {
            ({ result } = await convertWsdl(readRepro('i13-localPrefix.wsdl'), { requestType }));
          }
          finally {
            console.error = consoleError;
          }
          expect(errors).to.deep.equal([]);
          expectBody(getBodies(result, 'Echo').request, [
            `    <rpc:Echo xmlns:rpc="urn:o" ${ENCODING}>`,
            '      <names xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
            ...STRING_ITEMS,
            '      </names>',
            '    </rpc:Echo>'
          ], requestType);
          expect(getBodies(result, 'Ping').request).to.equal([
            '    <p:Ping xmlns:p="urn:p">',
            '      <p:text>string</p:text>',
            '    </p:Ping>'
          ].join('\n'));
          getAllBodies(getCollection(result)).forEach((body) => {
            expect(body).to.not.include('<error>');
            expect(body).to.not.include('could not be found');
          });
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([]);
          }
        });

      it('writes a two-dimensional array in one row and an array of arrays as nested arrays (i13-multiDim)',
        async function() {
          const { result } = await convertWsdl(readRepro('i13-multiDim.wsdl'), { requestType }),
            nested = [
              '        <item xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
              '          <item xsi:type="xsd:string">string</item>',
              '          <item xsi:type="xsd:string">string</item>',
              '        </item>'
            ];
          expectBody(getBodies(result, 'Grid').request, [
            `    <rpc:Grid xmlns:rpc="urn:o" ${ENCODING}>`,
            '      <grid xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2,1]">',
            ...STRING_ITEMS,
            '      </grid>',
            '    </rpc:Grid>'
          ], requestType);
          expectBody(getBodies(result, 'Jagged').request, [
            `    <rpc:Jagged xmlns:rpc="urn:o" ${ENCODING}>`,
            '      <rows xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[][2]">',
            ...nested,
            ...nested,
            '      </rows>',
            '    </rpc:Jagged>'
          ], requestType);
        });

      it('declares in soapenc:arrayType the members written, also where the copy limit cuts them',
        async function() {
          const ranks = '[]'.repeat(7),
            wsdl = readRepro('i13-multiDim.wsdl').replace('wsdl:arrayType="xsd:string[][]"',
              `wsdl:arrayType="xsd:string${ranks}"`),
            { result } = await convertWsdl(wsdl, { requestType }),
            envelope = getRequestBody(getNamedRequests(result, 'Jagged')[0]),
            sizes = getArraySizes(envelope);
          expect(sizes).to.have.length.above(64);
          sizes.forEach((size) => { expect(size.declared, size.value).to.equal(size.members); });
          // Seven nested arrays of two members would write 128 strings; no element is written more than 64 times.
          expect(envelope.match(/<item xsi:type="xsd:string">/g)).to.have.length(64);
        });

      it('writes the encoded array of the parallel write-up with an arrayType and members (i13b)', async function() {
        const { result } = await convertWsdl(readRepro('i13b.wsdl'), { requestType }),
          { request, response } = getBodies(result, 'Echo');
        [request, response].forEach((body) => {
          const document = libxmljs.parseXml(`<r xmlns:soap="urn:s">${body}</r>`),
            array = document.get('//*[@*[local-name()="arrayType"]]');
          expect(array.attr('arrayType').value()).to.match(/^xsd:string\[\d+\]$/);
          expect(array.childNodes().filter((node) => { return node.type() === 'element'; })).to.not.be.empty;
          expect(body).to.not.include('<@');
        });
        expectBody(response, [
          `    <rpc:EchoResponse xmlns:rpc="urn:arr" ${ENCODING}>`,
          '      <return xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
          ...STRING_ITEMS,
          '      </return>',
          '    </rpc:EchoResponse>'
        ], requestType);
      });

      it('writes well-formed axis1 bodies whose arrays declare the members they hold', async function() {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          bodies = getAllBodies(getCollection(result)),
          structArray = getBodies(result, 'echoStructArray').request,
          struct = [
            '        <item xsi:type="s:SOAPStruct">',
            '          <varString xsi:type="xsd:string">string</varString>',
            '          <varInt xsi:type="xsd:int">100</varInt>',
            '          <varFloat xsi:type="xsd:float">2</varFloat>',
            '        </item>'
          ];
        expect(bodies).to.have.length.above(50);
        bodies.filter(Boolean).forEach((body) => {
          expect(isWellFormed(body)).to.equal(true);
          expect(isNamespaceWellFormed(body)).to.equal(true);
          expect(body).to.not.include('<@_');
          getArraySizes(body).forEach((size) => { expect(size.declared, size.value).to.equal(size.members); });
        });
        expect(getBodies(result, 'echoStringArray').request).to.include([
          '      <inputStringArray xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
          ...STRING_ITEMS,
          '      </inputStringArray>'
        ].join('\n'));
        expectBody(structArray, [
          `    <rpc:echoStructArray xmlns:rpc="http://soapinterop.org/" ${ENCODING} ` +
            'xmlns:s="http://soapinterop.org/xsd">',
          '      <inputStructArray xsi:type="soapenc:Array" soapenc:arrayType="s:SOAPStruct[2]">',
          ...struct,
          ...struct,
          '      </inputStructArray>',
          '    </rpc:echoStructArray>'
        ], requestType);
        expect(getBodies(result, 'echo2DStringArray').request).to.include(
          '<input2DStringArray xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2,1]">');
      });

      it('writes an attribute whose reference does not resolve as a placeholder, its prefix declared',
        async function() {
          const unnamed = readRepro('i13b.wsdl').replace(' wsdl:arrayType="xsd:string[]"', ''),
            literal = unnamed.replace(/use="encoded"/g, 'use="literal"'),
            encoded = (await convertWsdl(unnamed, { requestType })).result,
            literalBody = getBodies((await convertWsdl(literal, { requestType })).result, 'Echo').request,
            encodedBody = getBodies(encoded, 'Echo').request,
            placeholder = 'soapenc:arrayType="The element or type could not be found soapenc:arrayType"';
          expect(literalBody).to.equal([
            `    <rpc:Echo xmlns:rpc="urn:arr" xmlns:soapenc="${SOAP_ENCODING}">`,
            `      <names ${placeholder}/>`,
            '    </rpc:Echo>'
          ].join('\n'));
          expect(encodedBody).to.include(`<names xsi:type="tns:ArrayOfString" ${placeholder}/>`);
          [encodedBody, literalBody].forEach((body) => {
            expect(isNamespaceWellFormed(`<r xmlns:soap="urn:s">${body}</r>`)).to.equal(true);
          });
          if (requestType === 'SOAP') {
            expect(encoded.warnings).to.deep.include({
              code: 'ELEMENT_NOT_FOUND',
              message: 'The attribute arrayType in the input of operation Echo could not be resolved from the ' +
                'schema (soapenc:arrayType), so the generated XML contains a placeholder.',
              operation: 'Echo', binding: 'B', part: 'input', attribute: 'arrayType'
            });
          }
        });

      it('writes the attributes of a type= part as the element= part writes them', async function() {
        const tagged = readRepro('i13.wsdl').replace('<xsd:complexType name="ArrayOfString">',
            '<xsd:simpleType name="Color"><xsd:restriction base="xsd:string"><xsd:enumeration value="RED"/>' +
            '</xsd:restriction></xsd:simpleType><xsd:complexType name="Tagged"><xsd:sequence>' +
            '<xsd:element name="v" type="xsd:string"/></xsd:sequence><xsd:attribute name="m" type="tns:Missing"/>' +
            '<xsd:attribute name="loc" type="tns:Color"/></xsd:complexType>' +
            '<xsd:element name="Root" type="tns:Tagged"/><xsd:complexType name="ArrayOfString">'),
          typePart = (await convertWsdl(tagged.replace('type="tns:ArrayOfString"', 'type="tns:Tagged"'),
            { requestType })).result,
          elementPart = (await convertWsdl(tagged.replace('type="tns:ArrayOfString"', 'element="tns:Root"'),
            { requestType })).result,
          attributes = 'm="The element or type could not be found tns:Missing" loc="RED"',
          features = await convertCorpus('xsd-features.wsdl', { requestType });
        expect(getBodies(typePart, 'Echo').request).to.include(`<names xsi:type="tns:Tagged" ${attributes}>`);
        expect(getBodies(elementPart, 'Echo').request).to.include(
          `<tns:Root xsi:type="tns:Tagged" ${attributes}>`);
        if (requestType === 'SOAP') {
          [typePart, elementPart].forEach((result) => {
            expect(result.warnings).to.deep.equal([{
              code: 'ELEMENT_NOT_FOUND',
              message: 'The attribute m in the input of operation Echo could not be resolved from the schema ' +
                '(tns:Missing), so the generated XML contains a placeholder.',
              operation: 'Echo', binding: 'B', part: 'input', attribute: 'm'
            }]);
          });
        }
        expect(getAllBodies(getCollection(features.result)).join('\n')).to.include(
          '<f:models xmlns:f="urn:acme:features" local="100" f:globalAttr="string">');
      });

      it('writes the placeholder in the members of an array whose member type is missing', async function() {
        const wsdl = readRepro('i13.wsdl').replace('wsdl:arrayType="xsd:string[]"',
            'wsdl:arrayType="tns:Missing[]"'),
          { result } = await convertWsdl(wsdl, { requestType }),
          axis = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          member = (type) => { return `        <item>The element or type could not be found ${type}</item>`; };
        expect(getBodies(result, 'Echo').request).to.equal([
          `    <rpc:Echo xmlns:rpc="urn:o" ${ENCODING} xmlns:tns="urn:o">`,
          '      <names xsi:type="soapenc:Array" soapenc:arrayType="tns:Missing[2]">',
          member('tns:Missing'),
          member('tns:Missing'),
          '      </names>',
          '    </rpc:Echo>'
        ].join('\n'));
        expect(getBodies(axis.result, 'echoMapArray').request).to.include([
          '      <input xsi:type="soapenc:Array" soapenc:arrayType="xml-soap:Map[2]">',
          member('xml-soap:Map'),
          member('xml-soap:Map'),
          '      </input>'
        ].join('\n'));
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{
            code: 'ELEMENT_NOT_FOUND',
            message: 'The element item in the input of operation Echo could not be resolved from the schema ' +
              '(tns:Missing), so the generated XML contains a placeholder.',
            operation: 'Echo', binding: 'B', part: 'input', element: 'item'
          }]);
        }
      });

      it('writes unqualified array members in a schema whose elements are qualified', async function() {
        const wsdl = readRepro('i13-structItem.wsdl').replace('<xsd:schema targetNamespace="urn:o">',
            '<xsd:schema targetNamespace="urn:o" elementFormDefault="qualified">'),
          { request } = getBodies((await convertWsdl(wsdl, { requestType })).result, 'Echo'),
          items = [
            '        <item xsi:type="tns:Pt">',
            '          <tns:x xsi:type="xsd:int">100</tns:x>',
            '        </item>'
          ];
        expectBody(request, [
          `    <rpc:Echo xmlns:rpc="urn:o:rpc" ${ENCODING} xmlns:tns="urn:o">`,
          '      <points xsi:type="soapenc:Array" soapenc:arrayType="tns:Pt[2]">',
          ...items,
          ...items,
          '      </points>',
          '    </rpc:Echo>'
        ], requestType);
      });

      it('writes SOAP encoding types named like XSD built-ins as those built-ins (i13-soapencTypes)',
        async function() {
          const { result } = await convertWsdl(readRepro('i13-soapencTypes.wsdl'), { requestType });
          expectBody(getBodies(result, 'Op').request, [
            `    <rpc:Op xmlns:rpc="urn:r" ${ENCODING} xmlns:tns="urn:ex">`,
            '      <p xsi:type="tns:Person">',
            '        <name xsi:type="soapenc:string">string</name>',
            '        <age xsi:type="soapenc:int">100</age>',
            '        <ext>The element or type could not be found imp:Ext</ext>',
            '        <later xsi:type="tns:Later">',
            '          <z xsi:type="xsd:string">string</z>',
            '        </later>',
            '      </p>',
            '      <s xsi:type="soapenc:string">string</s>',
            '    </rpc:Op>'
          ], requestType);
          // The element= path is unchanged: it writes the SOAP encoding types as "default value".
          expect(getBodies(result, 'Doc').request).to.equal([
            '    <PersonEl xmlns="urn:ex">',
            '      <name>default value</name>',
            '      <age>default value</age>',
            '      <ext>The element or type could not be found imp:Ext</ext>',
            '      <later>',
            '        <z>string</z>',
            '      </later>',
            '    </PersonEl>'
          ].join('\n'));
          if (requestType === 'SOAP') {
            expect(result.warnings.map((warning) => { return warning.element; })).to.deep.equal(['ext', 'ext']);
          }
        });

      it('keeps a type named like an array member and shared with another field (i13-sharedItemType)',
        async function() {
          const content = readRepro('i13-sharedItemType.wsdl'),
            holder = ['      <h>', '        <tns:item>', '          <tns:v>string</tns:v>', '        </tns:item>',
              '      </h>'],
            member = ['        <item>', '          <tns:v>string</tns:v>', '        </item>'],
            shared = getBodies((await convertWsdl(content, { requestType })).result, 'R').request,
            unused = getBodies((await convertWsdl(content.replace('<part name="a" type="tns:ArrayOfItem"/>', ''),
              { requestType })).result, 'R').request;
          expect(shared).to.equal(['    <rpc:R xmlns:rpc="urn:r" xmlns:tns="urn:ex">', ...holder, '      <a>',
            ...member, ...member, '      </a>', '    </rpc:R>'].join('\n'));
          expect(unused).to.equal(['    <rpc:R xmlns:rpc="urn:r" xmlns:tns="urn:ex">', ...holder, '    </rpc:R>']
            .join('\n'));
        });

      it('labels with a prefix that elements carry without writing it (i13-unwrittenPrefix)', async function() {
        const { result } = await convertWsdl(readRepro('i13-unwrittenPrefix.wsdl'), { requestType });
        // <pp> is empty for reasons of a chameleon type lookup; the unprefixed part type is in no namespace.
        expect(getBodies(result, 'Op').request).to.equal([
          `    <rpc:Op xmlns:rpc="urn:ex:rpc" ${ENCODING} xmlns:tns="urn:ex">`,
          '      <h xsi:type="tns:H">',
          '        <pp/>',
          '      </h>',
          '      <p>',
          '        <x xsi:type="xsd:int">100</x>',
          '      </p>',
          '    </rpc:Op>'
        ].join('\n'));
      });
    });
  });

  it('never writes an attribute child holding element content as an element', function() {
    const xmlParser = new XMLParser(),
      element = {
        name: 'Root', isComplex: true, type: 'complex', children: [
          { name: '@x:arrayType', isComplex: true, type: 'arrayType', children: [] },
          { name: 'a', isComplex: false, type: 'string', children: [] }
        ]
      },
      xml = xmlParser.parseObjectToXML(new SOAPBody(xmlParser).create(element));
    expect(xml).to.equal('<Root>\n  <a>string</a>\n</Root>\n');
  });
});

describe('Issue 21: rpc style', function() {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('names the rpc literal wrapper after the operation, in the soap:body namespace (i21)', async function() {
        const { result } = await convertWsdl(readRepro('i21.wsdl'), { requestType }),
          add = getBodies(result, 'Add'),
          move = getBodies(result, 'Move');
        // The TagItem target of the Postman decision samples an xsd:int part 100, which overrides #21's <a>2</a>.
        expect(add.request).to.match(requestType === 'SOAP' ?
          /<(\w+):Add xmlns:\1="urn:calc:rpc">\s*<a>100<\/a>\s*<b>100<\/b>/ :
          /<(\w+):Add xmlns:\1="urn:calc:rpc">\s*<a>\d+<\/a>\s*<b>\d+<\/b>/);
        expect(add.request).to.not.include('<AddIn');
        expectBody(add.request, [
          '    <rpc:Add xmlns:rpc="urn:calc:rpc">',
          '      <a>100</a>',
          '      <b>100</b>',
          '    </rpc:Add>'
        ], requestType);
        expect(add.response).to.include(':AddResponse xmlns:rpc="urn:calc:rpc"');
        expect(add.response).to.include('<sum>');
        expect(add.response).to.not.include('<AddOut');
        expectBody(move.request, [
          '    <rpc:Move xmlns:rpc="urn:calc:rpc">',
          '      <from>',
          '        <x>100</x>',
          '        <y>100</y>',
          '      </from>',
          '    </rpc:Move>'
        ], requestType);
        expect(move.response).to.match(/<rpc:MoveResponse xmlns:rpc="urn:calc:rpc">\s*<to>\s*<x>\d+<\/x>/);
        [move.request, move.response].forEach((body) => { expect(body).to.not.include('<Point>'); });
        getAllBodies(getCollection(result)).forEach((body) => {
          expect(body).to.not.include('xsi:type');
          expect(body).to.not.include('encodingStyle');
        });
      });

      it('writes the TagItem target of the Postman decision exactly (i21-tagItem)', async function() {
        const { result } = await convertWsdl(readRepro('i21-tagItem.wsdl'), { requestType });
        expectBody(getBodies(result, 'TagItem').request, [
          `    <rpc:TagItem xmlns:rpc="urn:ex:rpc" ${ENCODING}>`,
          '      <itemId xsi:type="xsd:int">100</itemId>',
          '      <tags xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
          ...STRING_ITEMS,
          '      </tags>',
          '    </rpc:TagItem>'
        ], requestType);
        expectBody(getBodies(result, 'TagItem').response, [
          `    <rpc:TagItemResponse xmlns:rpc="urn:ex:rpc" ${ENCODING}>`,
          '      <return xsi:type="xsd:boolean">true</return>',
          '    </rpc:TagItemResponse>'
        ], requestType);
      });

      it('takes the style from soap:binding and labels the encoded axis1 echoString', async function() {
        const { result } = await convertCorpus('axis1-interop-rpc-encoded.wsdl', { requestType }),
          { request, response } = getBodies(result, 'echoString');
        expect(request).to.equal([
          `    <rpc:echoString xmlns:rpc="http://soapinterop.org/" ${ENCODING}>`,
          '      <inputString xsi:type="xsd:string">string</inputString>',
          '    </rpc:echoString>'
        ].join('\n'));
        expect(response).to.equal([
          `    <rpc:echoStringResponse xmlns:rpc="http://soapinterop.org/" ${ENCODING}>`,
          '      <return xsi:type="xsd:string">string</return>',
          '    </rpc:echoStringResponse>'
        ].join('\n'));
        expectBody(getBodies(result, 'echoStruct').request, [
          `    <rpc:echoStruct xmlns:rpc="http://soapinterop.org/" ${ENCODING} xmlns:s="http://soapinterop.org/xsd">`,
          '      <inputStruct xsi:type="s:SOAPStruct">',
          '        <varString xsi:type="xsd:string">string</varString>',
          '        <varInt xsi:type="xsd:int">100</varInt>',
          '        <varFloat xsi:type="xsd:float">2</varFloat>',
          '      </inputStruct>',
          '    </rpc:echoStruct>'
        ], requestType);
        expect(getBodies(result, 'echoNestedStruct').request).to.match(
          /<varStruct xsi:type="s:SOAPStruct">\s*<varString xsi:type="xsd:string">string<\/varString>/);
      });

      it('leaves document style unchanged: no wrapper and no type labels (hello_world, wcf)', async function() {
        const helloWorld = await convertCorpus('hello_world.wsdl', { requestType }),
          wcf = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' });
        expect(getBodies(helloWorld.result, 'greetMe').request).to.equal([
          '    <greetMe xmlns="http://apache.org/hello_world_soap_http/types">',
          '      <requestType>string</requestType>',
          '    </greetMe>'
        ].join('\n'));
        // A document style type= part is the type of Body itself, here xs:any, so Body is empty (issue 24).
        expect(getExamples(getNamedRequests(wcf.result, 'MessageRequestReply')[0])[0].body)
          .to.include('<soap12:Body/>');
        [helloWorld, wcf].forEach(({ result }) => {
          getAllBodies(getCollection(result)).forEach((body) => {
            expect(body).to.not.match(/<rpc\d*:/);
            expect(body).to.not.include('xsi:type');
            expect(body).to.not.include('encodingStyle');
          });
        });
      });

      it('writes the rpc wrapper unqualified when soap:body has no namespace', async function() {
        const envelopeStyles = await convertCorpus('envelope-styles.wsdl', { requestType }),
          sum = getBodies((await convertWsdl(readRepro('i21-noNamespace.wsdl'), { requestType })).result, 'Sum');
        expectBody(getBodies(envelopeStyles.result, 'LegacyQuote').response, [
          '    <LegacyQuoteResponse>',
          '      <total>100</total>',
          '    </LegacyQuoteResponse>'
        ], requestType);
        expectBody(sum.request, ['    <Sum>', '      <a>100</a>', '      <b>100</b>', '    </Sum>'], requestType);
        expectBody(sum.response, ['    <SumResponse>', '      <total>100</total>', '    </SumResponse>'],
          requestType);
      });

      it('writes envelope-styles Quote and LegacyQuote with the operation wrapper and part accessors',
        async function() {
          const { result } = await convertCorpus('envelope-styles.wsdl', { requestType });
          getNamedRequests(result, 'Quote').forEach((request) => {
            expectBody(getBodyContent(getRequestBody(request)), [
              '    <rpc:Quote xmlns:rpc="urn:acme:rpc" xmlns:tns="urn:acme:orders">',
              '      <customer>',
              '        <tns:street>string</tns:street>',
              '        <tns:city>string</tns:city>',
              '      </customer>',
              '      <count>100</count>',
              '    </rpc:Quote>'
            ], requestType);
          });
          getNamedRequests(result, 'LegacyQuote').forEach((request) => {
            const body = getBodyContent(getRequestBody(request)),
              envelopePrefix = (/<(\w+):Envelope/).exec(getRequestBody(request))[1],
              encodingStyle = envelopePrefix === 'soap12' ? 'http://www.w3.org/2003/05/soap-encoding' :
                SOAP_ENCODING;
            expect(body).to.match(new RegExp(`^    <rpc:LegacyQuote xmlns:rpc="urn:acme:rpc" ${envelopePrefix}:` +
              `encodingStyle="${encodingStyle}" `));
            expect(body).to.include([
              '      <names xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">',
              ...STRING_ITEMS,
              '      </names>'
            ].join('\n'));
            expect(body).to.include('<flag xsi:type="xsd:boolean">true</flag>');
          });
        });

      it('keeps the schema form of accessor children and writes an element= part as the global element',
        async function() {
          const { result } = await convertWsdl(readRepro('i21-rpcMixed.wsdl'), { requestType }),
            { request, response } = getBodies(result, 'Draw');
          expectBody(request, [
            '    <rpc:Draw xmlns:rpc="urn:svc:rpc" xmlns:t="urn:types">',
            '      <at>',
            '        <t:x>100</t:x>',
            '        <t:y>100</t:y>',
            '      </at>',
            '      <t:Label>string</t:Label>',
            '    </rpc:Draw>'
          ], requestType);
          expect(response).to.equal([
            '    <rpc:DrawResponse xmlns:rpc="urn:svc:rpc" xmlns:t="urn:types">',
            '      <t:Label>string</t:Label>',
            '    </rpc:DrawResponse>'
          ].join('\n'));
        });

      it('picks wrapper and label prefixes that the message does not use otherwise (i21-prefixCollision)',
        async function() {
          const { result } = await convertWsdl(readRepro('i21-prefixCollision.wsdl'), { requestType }),
            [literal, encoded] = getNamedRequests(result, 'Move').map((request) => {
              return getBodyContent(getRequestBody(request));
            });
          expectBody(literal, [
            '    <rpc1:Move xmlns:rpc1="urn:svc:rpc" xmlns:rpc="urn:types">',
            '      <to>',
            '        <rpc:x>100</rpc:x>',
            '        <rpc:note/>',
            '      </to>',
            '    </rpc1:Move>'
          ], requestType);
          expectBody(encoded, [
            `    <rpc1:Move xmlns:rpc1="urn:svc:rpc" ${ENCODING} xmlns:soapenc1="urn:not-soap-encoding" ` +
              'xmlns:rpc="urn:types">',
            '      <to xsi:type="rpc:Point">',
            '        <rpc:x xsi:type="xsd:int">100</rpc:x>',
            '        <rpc:note xsi:type="soapenc1:Note"/>',
            '      </to>',
            '    </rpc1:Move>'
          ], requestType);
        });

      it('uses each direction\'s namespace and labels SOAP 1.2, document/encoded and fault bodies',
        async function() {
          const { result } = await convertWsdl(readRepro('i21-namespaces.wsdl'), { requestType }),
            echo = getNamedRequests(result, 'Echo')[0],
            examples = getExamples(echo),
            fault = examples.find((example) => { return example.statusCode === 500; }).body,
            encoding = ENCODING.replace('soap:', 'soap12:');
          expect(getBodyContent(getRequestBody(echo))).to.equal([
            `    <rpc:Echo xmlns:rpc="urn:svc:echo" ${encoding}>`,
            '      <text xsi:type="xsd:string">string</text>',
            '    </rpc:Echo>'
          ].join('\n'));
          expect(getBodyContent(examples[0].body)).to.equal([
            `    <rpc:EchoResponse xmlns:rpc="urn:svc:echoResponse" ${encoding}>`,
            '      <return xsi:type="xsd:string">string</return>',
            '    </rpc:EchoResponse>'
          ].join('\n'));
          expect(fault).to.match(new RegExp(`<tns:Problem xmlns:tns="urn:svc" ${encoding}>\\s*` +
            '<tns:code xsi:type="xsd:int">\\d+</tns:code>'));
          expect(getBodyContent(getRequestBody(getNamedRequests(result, 'Notify')[0]))).to.equal(
            '    <tns:Notice xmlns:tns="urn:svc" soap12:encodingStyle="http://www.w3.org/2003/05/soap-encoding" ' +
            encoding.replace(/^\S+ /, '') + ' xsi:type="xsd:string">string</tns:Notice>');
          getAllBodies(getCollection(result)).forEach((body) => {
            expect(isNamespaceWellFormed(body)).to.equal(true);
          });
        });

      it('resolves a type= part among the types and an element= part among the elements', async function() {
        const wsdl = readRepro('i21.wsdl')
            .replace('<xsd:complexType name="Point">', '<xsd:element name="Point" type="xsd:boolean"/>' +
              '<xsd:complexType name="Point">')
            .replace('<wsdl:part name="to" type="tns:Point"/>', '<wsdl:part name="to" element="tns:Point"/>'),
          { result } = await convertWsdl(wsdl, { requestType }),
          move = getBodies(result, 'Move');
        expect(move.request).to.match(/<from>\s*<x>\d+<\/x>\s*<y>\d+<\/y>\s*<\/from>/);
        expect(move.response).to.match(
          /<rpc:MoveResponse xmlns:rpc="urn:calc:rpc" xmlns:tns="urn:calc">\s*<tns:Point>(true|false)<\/tns:Point>/);
      });

      it('keeps url, action and name of the rpc requests', async function() {
        const { result } = await convertWsdl(readRepro('i21.wsdl'), { requestType }),
          add = getNamedRequests(result, 'Add')[0];
        if (requestType === 'SOAP') {
          expect(add.url).to.equal('{{CalcPortBaseUrl}}/calc');
          expect(add.action).to.equal('urn:calc#Add');
          expect(add.settings).to.deep.equal({ soapVersion: '1.1' });
        }
        else {
          expect(add.request.url).to.deep.include({ host: ['{{CalcPortBaseUrl}}'], path: ['calc'] });
          expect(add.request.header.find((header) => { return header.key === 'SOAPAction'; }).value)
            .to.equal('urn:calc#Add');
        }
      });
    });
  });

  it('reports no warning for the rpc repros (SOAP)', async function() {
    for (const repro of ['i21.wsdl', 'i21-tagItem.wsdl', 'i21-rpcMixed.wsdl', 'i21-noNamespace.wsdl',
      'i21-prefixCollision.wsdl', 'i21-namespaces.wsdl']) {
      const { result } = await convertWsdl(readRepro(repro));
      expect(result.warnings, repro).to.deep.equal([]);
    }
  });
});

describe('Issue 21: generated collections validate against their WSDL', function() {
  [
    ['i21', path.join(REPROS_DIR, 'i21.wsdl')],
    ['i21-tagItem', path.join(REPROS_DIR, 'i21-tagItem.wsdl')],
    ['axis1-interop-rpc-encoded', path.join(CORPUS_DIR, 'axis1-interop-rpc-encoded.wsdl')],
    ['hello_world (document style control)', path.join(CORPUS_DIR, 'hello_world.wsdl')]
  ].forEach(([name, file]) => {
    it(`matches every generated request of ${name} to its operation, without a mismatch`, async function() {
      const { items, result } = await validateGenerated(fs.readFileSync(file, 'utf8'));
      expect(items).to.not.be.empty;
      items.forEach((item) => {
        const endpoints = result.requests[item.id].endpoints;
        // An operation whose messages have no parts gets no envelope (issue 23), so its request names no operation.
        if (item.name === 'echoVoid') {
          expect(endpoints).to.deep.equal([]);
          return;
        }
        expect(endpoints, item.name).to.have.length(1);
        expect(endpoints[0].endpoint, item.name).to.match(new RegExp(` ${item.name}$`));
        expect(endpoints[0].mismatches, item.name).to.deep.equal([]);
        Object.values(endpoints[0].responses).forEach((response) => {
          expect(response.mismatches, item.name).to.deep.equal([]);
        });
      });
    });
  });

  [
    ['a wrapper outside the soap:body namespace', 'urn:calc:rpc', 'urn:wrong', 'INVALID_BODY',
      'The rpc wrapper Add must be in the soap:body namespace "urn:calc:rpc"'],
    ['an accessor no part names', '<a>100</a>', '<a>100</a><zzz>notanumber</zzz>', 'INVALID_BODY',
      'The accessor zzz is not a part of the message'],
    ['a part without its accessor', /\s*<b>100<\/b>/, '', 'MISSING_IN_REQUEST', 'The part b has no accessor b'],
    ['an accessor whose value does not match its built-in type', '<a>100</a>', '<a>notanumber</a>', 'INVALID_TYPE',
      'The accessor a is not a valid xsd:int value: "notanumber"']
  ].forEach(([name, from, to, reasonCode, reason]) => {
    it(`reports ${name} in an rpc request`, async function() {
      const content = readRepro('i21.wsdl'),
        edit = (body) => { return body.replace(from, to); },
        detailed = (await validateEditedBody(content, 'Add', edit, { detailedBlobValidation: true })).endpoint,
        plain = (await validateEditedBody(content, 'Add', edit)).endpoint,
        mismatch = {
          property: 'BODY',
          transactionJsonPath: '$.request.body',
          schemaJsonPath: '//definitions//binding[@name="CalcBinding"]//operation[@name="Add"]'
        };
      expect(detailed.matched).to.equal(false);
      expect(detailed.mismatches).to.deep.equal([{ ...mismatch, reasonCode, reason }]);
      // Without detailedBlobValidation, as for document bodies, the whole body gets the generic reason.
      expect(plain.mismatches).to.deep.equal([{ ...mismatch, reasonCode: 'INVALID_BODY',
        reason: 'The request body didn\'t match the specified schema' }]);
    });
  });

  it('suggests the generated body, or with detailed reasons the generated accessor, as a fix', async function() {
    const content = readRepro('i21.wsdl'),
      options = { suggestAvailableFixes: true, detailedBlobValidation: true },
      fix = async (edit) => {
        return (await validateEditedBody(content, 'Add', edit, options)).endpoint.mismatches[0].suggestedFix;
      },
      edit = (body) => { return body.replace('<a>100</a>', '<a>x</a>'); },
      plain = await validateEditedBody(content, 'Add', edit, { suggestAvailableFixes: true });
    expect(plain.endpoint.mismatches[0].suggestedFix).to.deep.equal({ key: '//soap:Body',
      actualValue: edit(plain.generated), suggestedValue: plain.generated });
    // Keys are written as the document path writes them: the payload xpath with local names, e.g. //Add/intA.
    expect(await fix(edit)).to.deep.equal({ key: '//Add/a', actualValue: 'x', suggestedValue: '100' });
    expect(await fix((body) => { return body.replace(/\s*<b>100<\/b>/, ''); })).to.deep.equal({
      key: '//Add', actualValue: '', suggestedValue: '<b>100</b>' });
    expect(await fix((body) => { return body.replace(/\s*<b>100<\/b>/, '<zzz/>'); }).then((suggestedFix) => {
      return suggestedFix.key;
    })).to.equal('//Add');
  });

  it('honours ignoreUnresolvedVariables and showMissingInSchemaErrors as document bodies do', async function() {
    const tagItem = readRepro('i21-tagItem.wsdl'),
      variable = (body) => { return body.replace('>100</itemId>', '>{{itemId}}</itemId>'); },
      extra = (body) => { return body.replace('<itemId', '<zzz/><itemId'); };
    expect((await validateEditedBody(tagItem, 'TagItem', variable)).endpoint.matched).to.equal(false);
    expect((await validateEditedBody(tagItem, 'TagItem', variable, { ignoreUnresolvedVariables: true }))
      .endpoint.mismatches).to.deep.equal([]);
    expect((await validateEditedBody(tagItem, 'TagItem', extra)).endpoint.matched).to.equal(false);
    expect((await validateEditedBody(tagItem, 'TagItem', extra, { showMissingInSchemaErrors: false }))
      .endpoint.mismatches).to.deep.equal([]);
  });

  it('expects the parts of the message, also those the converter does not write (i22)', async function() {
    const content = readRepro('i22.wsdl'),
      allParts = (body) => {
        return body.replace('</text>', '</text><when>2020-01-01T00:00:00Z</when><blob>aGk=</blob><any>x</any>');
      },
      options = { detailedBlobValidation: true };
    expect((await validateEditedBody(content, 'Echo', (body) => { return body; }, options)).endpoint.mismatches)
      .to.deep.equal([]);
    expect((await validateEditedBody(content, 'Echo', allParts, options)).endpoint.mismatches).to.deep.equal([]);
    expect((await validateEditedBody(content, 'Echo', (body) => {
      return allParts(body).replace('aGk=', 'not base64!');
    }, options)).endpoint.mismatches.map((mismatch) => { return mismatch.reason; }))
      .to.deep.equal(['The accessor blob is not a valid xsd:base64Binary value: "not base64!"']);
    expect((await validateEditedBody(content, 'Echo', (body) => {
      return body.replace('</text>', '</text><zzz/>');
    }, options)).endpoint.mismatches.map((mismatch) => { return mismatch.reason; }))
      .to.deep.equal(['The accessor zzz is not a part of the message']);
  });

  it('accepts leading whitespace, and nil and multi-reference accessors of an encoded body', async function() {
    const content = readRepro('i21-tagItem.wsdl'),
      options = { detailedBlobValidation: true },
      reasons = async (edit) => {
        return (await validateEditedBody(content, 'TagItem', edit, options)).endpoint.mismatches
          .map((mismatch) => { return mismatch.reason; });
      },
      href = (value) => {
        return (body) => {
          return body.replace('<itemId xsi:type="xsd:int">100</itemId>', '<itemId href="#id0"/>')
            .replace('</rpc:TagItem>', `</rpc:TagItem><multiRef id="id0">${value}</multiRef>`);
        };
      };
    expect(await reasons((body) => { return '\n  ' + body; })).to.deep.equal([]);
    expect(await reasons((body) => {
      return body.replace('<itemId xsi:type="xsd:int">100</itemId>', '<itemId xsi:nil="true"/>');
    })).to.deep.equal([]);
    expect(await reasons(href('5'))).to.deep.equal([]);
    expect(await reasons(href('abc'))).to.deep.equal(['The accessor itemId is not a valid xsd:int value: "abc"']);
    expect(await reasons((body) => { return body.replace('</rpc:TagItem>', ''); }))
      .to.deep.equal(['The body is not a SOAP envelope with a Body element']);
  });

  it('labels a part of a user type named like a built-in with that type and does not check its value',
    async function() {
      const content = readRepro('i21-tagItem.wsdl')
          .replace('<xsd:complexType name="ArrayOfString">', '<xsd:complexType name="int"><xsd:sequence>' +
            '<xsd:element name="hi" type="xsd:string"/></xsd:sequence></xsd:complexType>' +
            '<xsd:complexType name="ArrayOfString">')
          .replace('<wsdl:part name="itemId" type="xsd:int"/>',
            '<wsdl:part name="itemId" type="xsd:int"/><wsdl:part name="box" type="tns:int"/>'),
        { result } = await convertWsdl(content),
        edited = await validateEditedBody(content, 'TagItem', (body) => {
          return body.replace(/<box xsi:type="tns:int">[\s\S]*?<\/box>/, '<box>abc</box>');
        }, { detailedBlobValidation: true });
      expect(getBodies(result, 'TagItem').request).to.include(['      <box xsi:type="tns:int">',
        '        <hi xsi:type="xsd:string">string</hi>', '      </box>'].join('\n'));
      expect(edited.endpoint.mismatches).to.deep.equal([]);
    });

  it('reports a response whose root names no message of the operation as a mismatch', async function() {
    const content = readRepro('i21.wsdl'),
      add = (await validateGenerated(content)).items.find((item) => { return item.name === 'Add'; }),
      unknown = { ...add, response: [{ ...add.response[0], body: add.response[0].body.replace(/AddResponse/g,
        'Unknown') }] },
      response = (await validateItems(content, [unknown])).requests[add.id].endpoints[0]
        .responses[add.response[0].id];
    expect(response.matched).to.equal(false);
    expect(response.mismatches).to.deep.equal([{
      property: 'RESPONSE_BODY',
      transactionJsonPath: '$.response.body',
      schemaJsonPath: '//definitions//binding[@name="CalcBinding"]//operation[@name="Add"]',
      reasonCode: 'INVALID_RESPONSE_BODY',
      reason: 'The response body is not a message of the operation'
    }]);
  });
});
