const expect = require('chai').expect,
  { XMLParser } = require('../../../lib/XMLParser'),
  { SchemaBuilderXSD } = require('../../../lib/utils/SchemaBuilderXSD'),
  {
    convertFolder,
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    buildWsdl,
    getBodyContent,
    isWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  STRING = (name) => { return `<tns:${name}>string</tns:${name}>`; },
  LINE = '<tns:line><tns:sku>string</tns:sku></tns:line>',
  ORDER_TARGET = [
    '    <tns:Order xmlns:tns="urn:o">',
    '      <tns:tag>string</tns:tag>',
    '      <tns:tag>string</tns:tag>',
    '      <tns:line>',
    '        <tns:sku>string</tns:sku>',
    '      </tns:line>',
    '      <tns:line>',
    '        <tns:sku>string</tns:sku>',
    '      </tns:line>',
    '      <tns:note>string</tns:note>',
    '    </tns:Order>'
  ].join('\n'),
  CHAIN_DEPTH = 40,
  BASE_A_B = '<xsd:complexType name="Base"><xsd:sequence><xsd:element name="a" type="xsd:string"/>' +
    '<xsd:element name="b" type="xsd:string"/></xsd:sequence></xsd:complexType>',
  // Written by the converter before the repetition fixes, for derivations that have no maxOccurs.
  A_B_BODY = [
    '    <tns:Root xmlns:tns="urn:ex">',
    '      <tns:a>string</tns:a>',
    '      <tns:b>string</tns:b>',
    '    </tns:Root>'
  ].join('\n');

/**
 * Returns a global element Root with an anonymous complex type holding a sequence
 * @param {string} particles the content of the sequence
 * @returns {string} the schema element
 */
function root(particles) {
  return `<xsd:element name="Root"><xsd:complexType><xsd:sequence>${particles}</xsd:sequence></xsd:complexType>` +
    '</xsd:element>';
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
 * Returns the first request with the given name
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
 * Returns a complexContent derivation of tns:Base named Derived, and a global element Root of that type
 * @param {string} method restriction or extension
 * @param {string} particles the content of the derivation's sequence
 * @returns {string} the schema content
 */
function derived(method, particles) {
  return `<xsd:complexType name="Derived"><xsd:complexContent><xsd:${method} base="tns:Base"><xsd:sequence>` +
    `${particles}</xsd:sequence></xsd:${method}></xsd:complexContent></xsd:complexType>` +
    '<xsd:element name="Root" type="tns:Derived"/>';
}

/**
 * Converts a WSDL and returns the Body content of the request and of its response example
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<Array>} the two Body contents, as written
 */
async function convertBodies(content, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    request = getRequest(result, 'Root');
  return [getBodyContent(getRequestBody(request)), getBodyContent(getExamples(request)[0].body)];
}

/**
 * Counts the occurrences of a text
 * @param {string} text the text
 * @param {string} part the text to count
 * @returns {number} the count
 */
function count(text, part) {
  return String(text).split(part).length - 1;
}

/**
 * Builds a chain of named types, each holding a string and a repeated element of the next type
 * @param {number} depth the number of types
 * @returns {string} the schema content, with global element Root of the first type
 */
function buildChain(depth) {
  let types = '';
  for (let level = 0; level < depth; level++) {
    const next = level + 1 < depth ? `<xsd:element name="n" type="tns:D${level + 1}" maxOccurs="unbounded"/>` : '';
    types += `<xsd:complexType name="D${level}"><xsd:sequence><xsd:element name="v" type="xsd:string"/>${next}` +
      '</xsd:sequence></xsd:complexType>';
  }
  return types + '<xsd:element name="Root" type="tns:D0"/>';
}

describe('Generation fix 6: repeated elements are written max(2, minOccurs) times', function() {

  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes the decision target for the repro', async function() {
        expect(await convertBody(readRepro('i6.wsdl'), requestType, 'Place')).to.equal(ORDER_TARGET);
      });

      it('writes exactly two copies of a repeated built-in element, before the next sibling', async function() {
        const body = await convertBody(readRepro('i6.wsdl'), requestType, 'Place');
        expect(count(body, '<tns:tag>string</tns:tag>')).to.equal(2);
        expect(body.lastIndexOf('<tns:tag>')).to.be.below(body.indexOf('<tns:note>'));
        expect(body).to.not.include('<!--');
      });

      it('keeps the content of a repeated anonymous complex element in each copy', async function() {
        const body = compact(await convertBody(readRepro('i6.wsdl'), requestType, 'Place'));
        expect(count(body, LINE)).to.equal(2);
        expect(body.split(LINE).join('')).to.not.include('<tns:sku>');
      });

      it('writes maxOccurs="3" and maxOccurs="2" exactly as unbounded', async function() {
        const repro = readRepro('i6.wsdl'),
          bounded = repro.replace('name="tag" type="xsd:string" maxOccurs="unbounded"',
            'name="tag" type="xsd:string" maxOccurs="3"').replace('name="line" maxOccurs="unbounded"',
            'name="line" maxOccurs="2"');
        expect(bounded).to.not.equal(repro);
        expect(await convertBody(bounded, requestType, 'Place')).to.equal(ORDER_TARGET);
      });

      it('does not leave a parent empty when its only child repeats', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:element name="tag" type="xsd:string" ' +
          'maxOccurs="unbounded"/>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('tag')}${STRING('tag')}</tns:Root>`);
        expect(body).to.not.include('<tns:Root xmlns:tns="urn:ex"/>');
      });

      it('writes two integer samples of an optional repeated int', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:element name="qty" type="xsd:int" minOccurs="0" ' +
          'maxOccurs="unbounded"/>')), requestType);
        expect(body.match(/<tns:qty>-?\d+<\/tns:qty>/g)).to.have.lengthOf(2);
      });

      it('writes the attributes of each copy of a repeated anonymous element', async function() {
        const body = compact(await convertBody(buildWsdl(root('<xsd:element name="line" maxOccurs="unbounded">' +
          '<xsd:complexType><xsd:sequence><xsd:element name="sku" type="xsd:string"/></xsd:sequence>' +
          '<xsd:attribute name="no" type="xsd:int"/></xsd:complexType></xsd:element>')), requestType));
        expect(body.match(/<tns:line no="\d+"><tns:sku>string<\/tns:sku><\/tns:line>/g)).to.have.lengthOf(2);
      });

      it('repeats in the response example as in the request', async function() {
        const { result } = await convertWsdl(readRepro('i6.wsdl'), { requestType }),
          request = getRequest(result, 'Place'),
          example = getExamples(request)[0];
        expect(getBodyContent(example.body)).to.equal(ORDER_TARGET);
      });

      it('writes two copies of a repeated element of a named type', async function() {
        const body = await convertBody(buildWsdl('<xsd:complexType name="Line"><xsd:sequence>' +
          '<xsd:element name="sku" type="xsd:string"/></xsd:sequence></xsd:complexType>' +
          root('<xsd:element name="line" type="tns:Line" maxOccurs="unbounded"/>' +
          '<xsd:element name="other" type="tns:Line"/>')), requestType);
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${LINE}${LINE}` +
          '<tns:other><tns:sku>string</tns:sku></tns:other></tns:Root>');
      });

      it('writes minOccurs copies of a repeated element when minOccurs is above 2', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:element name="tag" type="xsd:string" minOccurs="3" ' +
          'maxOccurs="unbounded"/>')), requestType);
        expect(count(body, STRING('tag'))).to.equal(3);
      });

      it('repeats an element of an anonymous simple type and one with maxOccurs written with spaces',
        async function() {
          const body = compact(await convertBody(buildWsdl(root('<xsd:element name="level" maxOccurs="unbounded">' +
            '<xsd:simpleType><xsd:restriction base="xsd:string"><xsd:enumeration value="HI"/></xsd:restriction>' +
            '</xsd:simpleType></xsd:element><xsd:element name="tag" type="xsd:string" maxOccurs=" unbounded "/>')),
          requestType));
          expect(body).to.equal('<tns:Root xmlns:tns="urn:ex"><tns:level>HI</tns:level><tns:level>HI</tns:level>' +
            `${STRING('tag')}${STRING('tag')}</tns:Root>`);
        });

      it('repeats the elements an extension adds and those of its base', async function() {
        const body = await convertBody(buildWsdl('<xsd:complexType name="Base"><xsd:sequence>' +
          '<xsd:element name="id" type="xsd:string"/><xsd:element name="tag" type="xsd:string" ' +
          'maxOccurs="unbounded"/></xsd:sequence></xsd:complexType><xsd:complexType name="Derived">' +
          '<xsd:complexContent><xsd:extension base="tns:Base"><xsd:sequence><xsd:element name="extra" ' +
          'type="xsd:string" maxOccurs="3"/></xsd:sequence></xsd:extension></xsd:complexContent>' +
          '</xsd:complexType><xsd:element name="Root" type="tns:Derived"/>'), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('id') + STRING('tag') +
          STRING('tag') + STRING('extra') + STRING('extra') + '</tns:Root>');
      });

      it('repeats a ref to a global element of a complex type', async function() {
        const body = await convertBody(buildWsdl('<xsd:element name="Item"><xsd:complexType><xsd:sequence>' +
          '<xsd:element name="x" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element>' +
          root('<xsd:element ref="tns:Item" maxOccurs="unbounded"/>'), ['Root']), requestType),
          item = `<tns:Item>${STRING('x')}</tns:Item>`;
        expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${item}${item}</tns:Root>`);
      });

      it('repeats a ref to a global element of a named complex type, max(2, minOccurs) times', async function() {
        const schema = (occurs) => {
            return buildWsdl('<xsd:complexType name="L"><xsd:sequence><xsd:element name="x" type="xsd:string"/>' +
              '</xsd:sequence></xsd:complexType><xsd:element name="Line" type="tns:L"/>' +
              root(`<xsd:element ref="tns:Line" ${occurs}/><xsd:element name="n" type="xsd:string"/>`), ['Root']);
          },
          line = `<tns:Line>${STRING('x')}</tns:Line>`;
        expect(compact(await convertBody(schema('maxOccurs="unbounded"'), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${line}${line}${STRING('n')}</tns:Root>`);
        expect(compact(await convertBody(schema('minOccurs="3" maxOccurs="unbounded"'), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${line}${line}${line}${STRING('n')}</tns:Root>`);
      });

      it('counts the copies of same-named elements per type', async function() {
        const body = await convertBody(buildWsdl('<xsd:complexType name="A"><xsd:sequence>' +
          '<xsd:element name="v" type="xsd:string" maxOccurs="unbounded"/></xsd:sequence></xsd:complexType>' +
          '<xsd:complexType name="B"><xsd:sequence><xsd:element name="v" type="xsd:string"/></xsd:sequence>' +
          '</xsd:complexType>' + root('<xsd:element name="a" type="tns:A"/><xsd:element name="b" type="tns:B"/>')),
        requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          `<tns:a>${STRING('v')}${STRING('v')}</tns:a><tns:b>${STRING('v')}</tns:b></tns:Root>`);
      });

      it('terminates on an element that repeats the type holding it, and writes it twice', async function() {
        const node = (occurs) => {
          return buildWsdl('<xsd:complexType name="Node"><xsd:sequence>' +
            '<xsd:element name="label" type="xsd:string"/><xsd:element name="child" type="tns:Node" ' +
            `${occurs}/></xsd:sequence></xsd:complexType><xsd:element name="Root" type="tns:Node"/>`);
        };
        expect(compact(await convertBody(node('minOccurs="0" maxOccurs="unbounded"'), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('label')}<tns:child/><tns:child/></tns:Root>`);
        // The converter writes the recursion cut as an empty element, so one copy is today's output.
        expect(compact(await convertBody(node('minOccurs="0"'), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('label')}<tns:child/></tns:Root>`);
      });

      it('writes a repeated ref to the global element of the type holding it twice', async function() {
        const tree = (occurs) => {
          return buildWsdl('<xsd:complexType name="NodeT"><xsd:sequence>' +
            '<xsd:element name="label" type="xsd:string"/>' +
            `<xsd:element ref="tns:Node" minOccurs="0"${occurs}/></xsd:sequence></xsd:complexType>` +
            '<xsd:element name="Node" type="tns:NodeT"/>' + root('<xsd:element ref="tns:Node"/>'));
        };
        expect(compact(await convertBody(tree(' maxOccurs="unbounded"'), requestType))).to.equal(
          `<tns:Root xmlns:tns="urn:ex"><tns:Node>${STRING('label')}<tns:Node/><tns:Node/></tns:Node></tns:Root>`);
        expect(compact(await convertBody(tree(''), requestType))).to.equal(
          `<tns:Root xmlns:tns="urn:ex"><tns:Node>${STRING('label')}<tns:Node/></tns:Node></tns:Root>`);
      });

      it('writes the repeated named-type elements of a type that recurses through a ref twice', async function() {
        const folder = (folderOccurs, fileOccurs) => {
            return buildWsdl('<xsd:element name="Folder" type="tns:FolderType"/>' +
              '<xsd:complexType name="FileType"><xsd:sequence><xsd:element name="path" type="xsd:string"/>' +
              '</xsd:sequence></xsd:complexType><xsd:complexType name="FolderType"><xsd:sequence>' +
              '<xsd:element name="name" type="xsd:string"/>' +
              `<xsd:element ref="tns:Folder" minOccurs="0"${folderOccurs}/>` +
              `<xsd:element name="file" type="tns:FileType" minOccurs="0"${fileOccurs}/>` +
              '</xsd:sequence></xsd:complexType>', ['Folder']);
          },
          unbounded = ' maxOccurs="unbounded"',
          body = async (folderOccurs, fileOccurs) => {
            return compact(await convertBody(folder(folderOccurs, fileOccurs), requestType, 'Folder'));
          },
          start = `<tns:Folder xmlns:tns="urn:ex">${STRING('name')}`;
        expect(await body('', unbounded)).to.equal(`${start}<tns:Folder/><tns:file/><tns:file/></tns:Folder>`);
        expect(await body(unbounded, unbounded))
          .to.equal(`${start}<tns:Folder/><tns:Folder/><tns:file/><tns:file/></tns:Folder>`);
        expect(await body('', '')).to.equal(`${start}<tns:Folder/><tns:file/></tns:Folder>`);
      });

      it('writes twice the repeated elements of types that recurse through each other', async function() {
        const types = (occurs) => {
            return buildWsdl('<xsd:complexType name="A"><xsd:sequence><xsd:element name="va" type="xsd:string"/>' +
              `<xsd:element name="b" type="tns:B" minOccurs="0"${occurs}/></xsd:sequence></xsd:complexType>` +
              '<xsd:complexType name="B"><xsd:sequence><xsd:element name="vb" type="xsd:string"/>' +
              `<xsd:element name="a" type="tns:A" minOccurs="0"${occurs}/></xsd:sequence></xsd:complexType>` +
              '<xsd:element name="Root" type="tns:A"/>');
          },
          a = `<tns:a>${STRING('va')}<tns:b/><tns:b/></tns:a>`,
          b = `<tns:b>${STRING('vb')}${a}${a}</tns:b>`;
        expect(compact(await convertBody(types(' maxOccurs="unbounded"'), requestType)))
          .to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('va')}${b}${b}</tns:Root>`);
        expect(compact(await convertBody(types(''), requestType))).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          `${STRING('va')}<tns:b>${STRING('vb')}<tns:a>${STRING('va')}<tns:b/></tns:a></tns:b></tns:Root>`);
      });

      it('repeats the particles of a type from an include without targetNamespace', async function() {
        const cham = (content) => {
            return '<?xml version="1.0" encoding="UTF-8"?><xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" ' +
              `elementFormDefault="qualified"><xs:complexType name="Cham">${content}</xs:complexType></xs:schema>`;
          },
          // The converter resolves the included type only when the schema also imports one.
          wsdl = buildWsdl('<xsd:include schemaLocation="cham.xsd"/>' +
            '<xsd:import namespace="urn:imp" schemaLocation="imp.xsd"/>' +
            root('<xsd:element name="c" type="tns:Cham"/>')),
          imported = '<?xml version="1.0" encoding="UTF-8"?><xs:schema ' +
            'xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:imp"/>',
          convertChameleon = async (content) => {
            const { result } = await convertFolder([{ fileName: '/service.wsdl', content: wsdl },
              { fileName: '/cham.xsd', content: cham(content) }, { fileName: '/imp.xsd', content: imported }],
            { requestType });
            return compact(getBodyContent(getRequestBody(getRequest(result, 'Root'))));
          };
        expect(await convertChameleon('<xs:sequence><xs:element name="k" type="xs:string" ' +
          'maxOccurs="unbounded"/><xs:element name="v" type="xs:string"/></xs:sequence>'))
          .to.equal(`<tns:Root xmlns:tns="urn:ex"><tns:c>${STRING('k')}${STRING('k')}${STRING('v')}</tns:c>` +
            '</tns:Root>');
        expect(await convertChameleon('<xs:sequence maxOccurs="unbounded"><xs:element name="k" type="xs:string"/>' +
          '<xs:element name="v" type="xs:string"/></xs:sequence>'))
          .to.equal(`<tns:Root xmlns:tns="urn:ex"><tns:c>${STRING('k')}${STRING('v')}${STRING('k')}` +
            `${STRING('v')}</tns:c></tns:Root>`);
      });

      it('writes every copy of a repeated item although PlaceOrder has children its model does not explain',
        async function() {
          const { result } = await convertCorpus('envelope-styles.wsdl', { requestType }),
            body = compact(getBodyContent(getRequestBody(getRequest(result, 'PlaceOrder')))),
            item = '<tns:item currency="string" gift="true"><tns:sku>string</tns:sku><tns:quantity>100' +
              '</tns:quantity></tns:item>';
          expect(body).to.include('<tns:priority>low</tns:priority>' + item + item + '<tns:shape>');
          expect(count(body, '<tns:item ')).to.equal(2);
        });

      it('writes max(2, minOccurs) copies of an element a complexContent restriction repeats', async function() {
        const list = (minOccurs) => {
          return buildWsdl('<xsd:complexType name="ItemList"><xsd:sequence><xsd:element name="item" ' +
            'type="xsd:string" maxOccurs="unbounded"/></xsd:sequence></xsd:complexType><xsd:complexType ' +
            'name="ShortList"><xsd:complexContent><xsd:restriction base="tns:ItemList"><xsd:sequence>' +
            `<xsd:element name="item" type="xsd:string" minOccurs="${minOccurs}" maxOccurs="5"/></xsd:sequence>` +
            '</xsd:restriction></xsd:complexContent></xsd:complexType>' +
            root('<xsd:element name="list" type="tns:ShortList"/>'));
        };
        expect(compact(await convertBody(list(1), requestType))).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          `<tns:list>${STRING('item')}${STRING('item')}</tns:list></tns:Root>`);
        expect(compact(await convertBody(list(3), requestType))).to.equal('<tns:Root xmlns:tns="urn:ex">' +
          `<tns:list>${STRING('item')}${STRING('item')}${STRING('item')}</tns:list></tns:Root>`);
      });

      it('writes the restriction\'s own declaration of a repeated element, in the place of the base\'s',
        async function() {
          const body = await convertBody(buildWsdl(BASE_A_B.replace('name="b" type="xsd:string"',
            'name="b" type="xsd:string" maxOccurs="unbounded"') + derived('restriction',
            '<xsd:element name="a" type="xsd:string"/><xsd:element name="b" maxOccurs="3"><xsd:simpleType>' +
            '<xsd:restriction base="xsd:string"><xsd:enumeration value="ONLY"/></xsd:restriction>' +
            '</xsd:simpleType></xsd:element>')), requestType);
          expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex"><tns:a>string</tns:a>' +
            '<tns:b>ONLY</tns:b><tns:b>ONLY</tns:b></tns:Root>');
        });

      it('writes derivations without maxOccurs as before, each element once', async function() {
        const restates = derived('restriction', '<xsd:element name="a" type="xsd:string"/>' +
            '<xsd:element name="b" type="xsd:string"/>'),
          keepsSome = derived('restriction', '<xsd:element name="a" type="xsd:string"/>'),
          redeclares = derived('extension', '<xsd:element name="a" type="xsd:string"/>');
        expect(await convertBodies(buildWsdl(BASE_A_B + restates), requestType)).to.deep.equal([A_B_BODY, A_B_BODY]);
        expect(await convertBodies(buildWsdl(BASE_A_B.replace('name="b" type="xsd:string"',
          'name="b" type="xsd:string" minOccurs="0"') + keepsSome), requestType))
          .to.deep.equal([A_B_BODY, A_B_BODY]);
        expect(await convertBodies(buildWsdl(BASE_A_B + redeclares), requestType))
          .to.deep.equal([A_B_BODY, A_B_BODY]);
      });

      it('writes two siblings of one named type without maxOccurs as before (rpc type= part)', async function() {
        const { result } = await convertWsdl(readRepro('i6-sameTypeSiblings.wsdl'), { requestType }),
          response = getExamples(getRequest(result, 'Op'))[0];
        expect(compact(getBodyContent(response.body))).to.equal('<rpc:OpResponse xmlns:rpc="urn:ex"><result>' +
          '<errors at="string"><x>string</x></errors><messages at="string"><x>string</x></messages><n>string</n>' +
          '</result></rpc:OpResponse>');
      });

      it('writes two soapenc arrays of one type without maxOccurs as before, well-formed', async function() {
        const { result } = await convertWsdl(readRepro('i6-sameTypeSoapencArrays.wsdl'), { requestType }),
          response = getExamples(getRequest(result, 'Get'))[0],
          array = '<item xsi:type="xsd:string">string</item><item xsi:type="xsd:string">string</item>';
        expect(compact(getBodyContent(response.body))).to.equal('<rpc:GetResponse xmlns:rpc="urn:svc" ' +
          'soap:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" ' +
          'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
          'xmlns:soapenc="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns3="urn:types">' +
          '<result xsi:type="ns3:ResultDescription">' +
          `<errors xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">${array}</errors>` +
          `<messages xsi:type="soapenc:Array" soapenc:arrayType="xsd:string[2]">${array}</messages>` +
          '</result></rpc:GetResponse>');
        expect(isWellFormed(response.body)).to.equal(true);
      });

      it('lets a later repeated element keep its child when a choice branch has the same name', async function() {
        const body = await convertBody(buildWsdl(root('<xsd:choice><xsd:element name="y" type="xsd:string"/>' +
          '<xsd:element name="x" type="xsd:string"/></xsd:choice><xsd:element name="m" type="xsd:string"/>' +
          '<xsd:element name="x" type="xsd:string" maxOccurs="unbounded"/>')), requestType);
        expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('m') + STRING('x') + STRING('x') +
          STRING('y') + '</tns:Root>');
      });

      it('writes a repeated element whose name an earlier sibling uses max(2, minOccurs) times: a b a a',
        async function() {
          const body = await convertBody(buildWsdl(root('<xsd:element name="a" type="xsd:string"/>' +
            '<xsd:element name="b" type="xsd:string"/>' +
            '<xsd:element name="a" type="xsd:string" maxOccurs="unbounded"/>')), requestType);
          expect(compact(body)).to.equal('<tns:Root xmlns:tns="urn:ex">' + STRING('a') + STRING('b') + STRING('a') +
            STRING('a') + '</tns:Root>');
        });

      it('does not let a repeated ref to another namespace repeat a local element of the same name',
        async function() {
          const otherSchema = '<xsd:schema xmlns:o="urn:o" targetNamespace="urn:o" elementFormDefault="qualified">' +
              '<xsd:element name="x" type="xsd:int"/></xsd:schema>',
            particles = '<xsd:element ref="o:x" maxOccurs="unbounded"/><xsd:element name="m" type="xsd:string"/>' +
              '<xsd:element name="x" type="xsd:string"/>',
            content = buildWsdl('<xsd:import namespace="urn:o"/>' + root(particles))
              .replace('<xsd:schema targetNamespace="urn:ex"', `${otherSchema}<xsd:schema xmlns:o="urn:o" ` +
                'targetNamespace="urn:ex"'),
            body = await convertBody(content, requestType);
          // The local x has maxOccurs 1, whatever is written for the ref.
          expect(count(body, '<tns:x>')).to.equal(1);
        });

      it('repeats a ref to another namespace\'s element of a named type, but not a local one of its name',
        async function() {
          const otherSchema = '<xsd:schema xmlns:o="urn:o" targetNamespace="urn:o" elementFormDefault="qualified">' +
              '<xsd:complexType name="L"><xsd:sequence><xsd:element name="y" type="xsd:string"/></xsd:sequence>' +
              '</xsd:complexType><xsd:element name="x" type="o:L"/></xsd:schema>',
            particles = '<xsd:element ref="o:x" maxOccurs="unbounded"/><xsd:element name="m" type="xsd:string"/>' +
              '<xsd:element name="x" type="xsd:string"/>',
            content = buildWsdl('<xsd:import namespace="urn:o"/>' + root(particles))
              .replace('<xsd:schema targetNamespace="urn:ex"', `${otherSchema}<xsd:schema xmlns:o="urn:o" ` +
                'targetNamespace="urn:ex"'),
            body = compact(await convertBody(content, requestType));
          // Only the copies matter here: the converter writes the ref's tag name as it did before the fixes.
          expect(count(body, STRING('y'))).to.equal(2);
          expect(body.lastIndexOf(STRING('y'))).to.be.below(body.indexOf(STRING('m')));
          expect(count(body, STRING('x'))).to.equal(1);
        });

      it('writes a repeated element with a very large minOccurs 64 times, quickly, and its siblings as usual',
        async function() {
          const started = Date.now(),
            body = await convertBody(buildWsdl(root('<xsd:element name="a" type="xsd:string" minOccurs="100000" ' +
              'maxOccurs="unbounded"/><xsd:element name="k" type="xsd:string" maxOccurs="unbounded"/>')),
            requestType);
          expect(Date.now() - started).to.be.below(5000);
          expect(compact(body)).to.equal(`<tns:Root xmlns:tns="urn:ex">${STRING('a').repeat(64)}` +
            `${STRING('k').repeat(2)}</tns:Root>`);
        }).timeout(20000);

      it('writes 64 copies, not fewer, of an element with minOccurs 65 when its parent is written once',
        async function() {
          const body = await convertBody(buildWsdl(root('<xsd:element name="a" type="xsd:string" minOccurs="65" ' +
            'maxOccurs="unbounded"/><xsd:element name="k" type="xsd:string" maxOccurs="unbounded"/>')), requestType);
          expect(count(body, STRING('a'))).to.equal(64);
          expect(count(body, STRING('k'))).to.equal(2);
        });

      it('shares the 64-copy cap between the copies of a repeated parent', async function() {
        const body = compact(await convertBody(buildWsdl(root('<xsd:element name="p" maxOccurs="unbounded">' +
          '<xsd:complexType><xsd:sequence><xsd:element name="a" type="xsd:string" minOccurs="40" ' +
          'maxOccurs="unbounded"/><xsd:element name="k" type="xsd:string" maxOccurs="unbounded"/></xsd:sequence>' +
          '</xsd:complexType></xsd:element>')), requestType)),
          copy = `<tns:p>${STRING('a').repeat(32)}${STRING('k').repeat(2)}</tns:p>`;
        expect(body).to.equal(`<tns:Root xmlns:tns="urn:ex">${copy}${copy}</tns:Root>`);
      });

      it('keeps two refs to same-named elements of different namespaces, whichever of them repeats',
        async function() {
          const item = (prefix, child) => {
              return `<xsd:schema xmlns:${prefix}="urn:${prefix}" targetNamespace="urn:${prefix}" ` +
                'elementFormDefault="qualified"><xsd:element name="Item"><xsd:complexType><xsd:sequence>' +
                `<xsd:element name="${child}" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element>` +
                '</xsd:schema>';
            },
            convert = (refA, z) => {
              const particles = `<xsd:element ref="a:Item"${refA}/><xsd:element ref="b:Item"/>` +
                `<xsd:element name="z" type="xsd:string"${z}/>`;
              return convertBody(buildWsdl('<xsd:import namespace="urn:a"/><xsd:import namespace="urn:b"/>' +
                root(particles)).replace('<xsd:schema targetNamespace="urn:ex"', item('a', 'ax') + item('b', 'bx') +
                '<xsd:schema xmlns:a="urn:a" xmlns:b="urn:b" targetNamespace="urn:ex"'), requestType);
            },
            A_ITEM = '<a:Item><a:ax>string</a:ax></a:Item>',
            B_ITEM = '<b:Item><b:bx>string</b:bx></b:Item>',
            ROOT = '<tns:Root xmlns:tns="urn:ex" xmlns:a="urn:a" xmlns:b="urn:b">',
            zRepeated = compact(await convert('', ' maxOccurs="unbounded"')),
            aRepeated = compact(await convert(' maxOccurs="unbounded"', ''));
          expect(zRepeated).to.equal(`${ROOT}${A_ITEM}${B_ITEM}${STRING('z')}${STRING('z')}</tns:Root>`);
          expect(aRepeated).to.equal(`${ROOT}${A_ITEM}${A_ITEM}${B_ITEM}${STRING('z')}</tns:Root>`);
        });

      it('bounds the output of a deep chain of nested repeats and converts it quickly', async function() {
        const started = Date.now(),
          { result } = await convertWsdl(buildWsdl(buildChain(CHAIN_DEPTH)), { requestType }),
          body = getRequestBody(getRequest(result, 'Root')),
          values = count(body, '<tns:v>');
        expect(Date.now() - started).to.be.below(10000);
        expect(isWellFormed(body)).to.equal(true);
        // Unbounded, 2 copies per level would give 2^40 values; the cap allows at most 64 copies of each level.
        expect(values).to.be.above(64);
        expect(values).to.be.at.most(64 * CHAIN_DEPTH);
      }).timeout(20000);
    });
  });

  it('writes the same body in HTTP mode as in SOAP mode', async function() {
    expect(await convertBody(readRepro('i6.wsdl'), 'HTTP', 'Place'))
      .to.equal(await convertBody(readRepro('i6.wsdl'), 'SOAP', 'Place'));
  });

  it('reports no warning for the repro (SOAP)', async function() {
    const { result } = await convertWsdl(readRepro('i6.wsdl'));
    expect(result.warnings).to.deep.equal([]);
  });
});

describe('Generation fix 6: getSchemaWithSingleOccurrences', function() {
  const schema = '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:ex" ' +
      'targetNamespace="urn:ex"><xsd:complexType name="Line"><xsd:sequence><xsd:element name="sku" ' +
      'type="xsd:string"/></xsd:sequence></xsd:complexType><xsd:element name="Order"><xsd:complexType>' +
      '<xsd:sequence><xsd:element name="tag" type="xsd:string" maxOccurs="unbounded"/>' +
      '<xsd:element name="line" type="tns:Line" maxOccurs="unbounded"/></xsd:sequence></xsd:complexType>' +
      '</xsd:element><xsd:element name="Cart"><xsd:complexType><xsd:choice maxOccurs="unbounded">' +
      '<xsd:element name="add" type="xsd:string"/><xsd:element name="remove" type="xsd:string"/></xsd:choice>' +
      '</xsd:complexType></xsd:element></xsd:schema>',
    getElement = (schemaTag, name) => {
      return schemaTag['xsd:element'].find((element) => { return element['@_name'] === name; });
    },
    getOrderFields = (schemaTag) => {
      return getElement(schemaTag, 'Order')['xsd:complexType']['xsd:sequence']['xsd:element'];
    };

  it('removes maxOccurs from a built-in element in the copy and keeps the input unchanged', function() {
    const schemaTag = new XMLParser().parseToObject(schema)['xsd:schema'],
      copy = new SchemaBuilderXSD().getSchemaWithSingleOccurrences(schemaTag, 'xsd:', '@_');
    expect(getOrderFields(copy)[0]).to.not.have.property('@_maxOccurs');
    expect(getOrderFields(schemaTag)[0]['@_maxOccurs']).to.equal('unbounded');
  });

  it('keeps maxOccurs on an element of a named type, which xsd2jsonschema already reduces', function() {
    const schemaTag = new XMLParser().parseToObject(schema)['xsd:schema'],
      copy = new SchemaBuilderXSD().getSchemaWithSingleOccurrences(schemaTag, 'xsd:', '@_');
    expect(getOrderFields(copy)[1]['@_maxOccurs']).to.equal('unbounded');
  });

  it('removes maxOccurs from an element of a named type in a type that recurses through a ref', function() {
    const schemaTag = new XMLParser().parseToObject('<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" ' +
        'xmlns:tns="urn:ex" targetNamespace="urn:ex"><xsd:element name="Folder" type="tns:FolderType"/>' +
        '<xsd:complexType name="FileType"><xsd:sequence><xsd:element name="path" type="xsd:string"/></xsd:sequence>' +
        '</xsd:complexType><xsd:complexType name="FolderType"><xsd:sequence><xsd:element ref="tns:Folder" ' +
        'maxOccurs="unbounded"/><xsd:element name="file" type="tns:FileType" maxOccurs="unbounded"/>' +
        '</xsd:sequence></xsd:complexType></xsd:schema>')['xsd:schema'],
      copy = new SchemaBuilderXSD().getSchemaWithSingleOccurrences(schemaTag, 'xsd:', '@_'),
      getFields = (tag) => {
        return tag['xsd:complexType'].find((type) => { return type['@_name'] === 'FolderType'; })['xsd:sequence'];
      };
    expect(getFields(copy)['xsd:element'].map((field) => { return field['@_maxOccurs']; }))
      .to.deep.equal([undefined, undefined]);
    expect(getFields(schemaTag)['xsd:element'][1]['@_maxOccurs']).to.equal('unbounded');
  });

  it('replaces a repeated choice by a sequence of its branches in the copy only', function() {
    const schemaTag = new XMLParser().parseToObject(schema)['xsd:schema'],
      copy = new SchemaBuilderXSD().getSchemaWithSingleOccurrences(schemaTag, 'xsd:', '@_');
    expect(getElement(copy, 'Cart')['xsd:complexType']).to.deep.equal({
      'xsd:sequence': {
        'xsd:element': [{ '@_name': 'add', '@_type': 'xsd:string' }, { '@_name': 'remove', '@_type': 'xsd:string' }]
      }
    });
    expect(getElement(schemaTag, 'Cart')['xsd:complexType']['xsd:choice']['@_maxOccurs']).to.equal('unbounded');
  });
});
