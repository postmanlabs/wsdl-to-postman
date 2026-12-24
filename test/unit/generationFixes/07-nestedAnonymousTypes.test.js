const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { ElementResolver } = require('../../../lib/utils/ElementResolver'),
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
    getExamples,
    buildWsdl,
    getBodyContent,
    isWellFormed
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  ORDER_TARGET = [
    '    <tns:Order xmlns:tns="urn:o">',
    '      <tns:customer>',
    '        <tns:address>',
    '          <tns:city>string</tns:city>',
    '        </tns:address>',
    '      </tns:customer>',
    '    </tns:Order>'
  ].join('\n'),
  SIBLING_TARGET = [
    '    <tns:Order xmlns:tns="urn:o">',
    '      <tns:wrap>',
    '        <tns:line>',
    '          <tns:sku>string</tns:sku>',
    '        </tns:line>',
    '        <tns:inner>',
    '          <tns:x>string</tns:x>',
    '        </tns:inner>',
    '      </tns:wrap>',
    '    </tns:Order>'
  ].join('\n'),
  REPEATED_CHILD_TARGET = [
    '    <tns:Order xmlns:tns="urn:o">',
    '      <tns:lines>',
    '        <tns:line>',
    '          <tns:sku>string</tns:sku>',
    '        </tns:line>',
    '        <tns:line>',
    '          <tns:sku>string</tns:sku>',
    '        </tns:line>',
    '      </tns:lines>',
    '    </tns:Order>'
  ].join('\n'),
  THREE_LEVELS = '<xsd:element name="Root"><xsd:complexType><xsd:sequence><xsd:element name="lines">' +
    '<xsd:complexType><xsd:sequence><xsd:element name="line"><xsd:complexType><xsd:sequence>' +
    '<xsd:element name="sku" type="xsd:string"/></xsd:sequence></xsd:complexType></xsd:element></xsd:sequence>' +
    '</xsd:complexType></xsd:element></xsd:sequence></xsd:complexType></xsd:element>',
  THREE_LEVELS_TARGET = [
    '    <tns:Root xmlns:tns="urn:ex">',
    '      <tns:lines>',
    '        <tns:line>',
    '          <tns:sku>string</tns:sku>',
    '        </tns:line>',
    '      </tns:lines>',
    '    </tns:Root>'
  ].join('\n'),
  SAME_NAME = '<xsd:element name="Root"><xsd:complexType><xsd:sequence><xsd:element name="Root"><xsd:complexType>' +
    '<xsd:sequence><xsd:element name="Root"><xsd:complexType><xsd:sequence><xsd:element name="v" type="xsd:string"/>' +
    '</xsd:sequence></xsd:complexType></xsd:element></xsd:sequence></xsd:complexType></xsd:element></xsd:sequence>' +
    '</xsd:complexType></xsd:element>',
  SAME_NAME_TARGET = [
    '    <tns:Root xmlns:tns="urn:ex">',
    '      <tns:Root>',
    '        <tns:Root>',
    '          <tns:v>string</tns:v>',
    '        </tns:Root>',
    '      </tns:Root>',
    '    </tns:Root>'
  ].join('\n'),
  NAMED_RECURSION = '<xsd:complexType name="Node"><xsd:sequence><xsd:element name="label" type="xsd:string"/>' +
    '<xsd:element name="next" type="tns:Node" minOccurs="0"/></xsd:sequence></xsd:complexType>' +
    '<xsd:element name="Root" type="tns:Node"/>',
  NAMESPACE = 'urn:ex';

/**
 * Converts a WSDL and returns its first request
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, request }
 */
async function convertFirstRequest(content, requestType) {
  const { result } = await convertWsdl(content, { requestType });
  return { result, request: getRequests(getCollection(result))[0] };
}

/**
 * Reduces an element tree to its names, types and children
 * @param {object} element the element
 * @returns {object} { name, type, children }
 */
function shape(element) {
  return { name: element.name, type: element.type, children: (element.children || []).map(shape) };
}

/**
 * Builds the elements of a WSDL with the converter's schema builder, which resolves them with ElementResolver
 * @param {string} content the WSDL text
 * @returns {Array} the resolved elements
 */
function getResolvedElements(content) {
  const parsedXml = new XMLParser().parseToObject(content),
    informationService = new WsdlInformationService11(),
    wsdlObject = new WsdlParser(informationService).assignNamespaces(new WsdlObject(), parsedXml);
  return getElementsFromWSDL(parsedXml, getPrincipalPrefix(parsedXml, informationService.RootTagName),
    informationService.RootTagName, wsdlObject);
}

describe('Generation fix 7: nested anonymous types keep their content', function() {

  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function() {

      it('writes the expected output for the repro (two levels of nested anonymous types)', async function() {
        const { request } = await convertFirstRequest(readRepro('i7.wsdl'), requestType),
          envelope = getRequestBody(request);
        expect(getBodyContent(envelope)).to.equal(ORDER_TARGET);
        expect(isWellFormed(envelope)).to.equal(true);
      });

      it('expands an anonymous element next to a sibling of a named type', async function() {
        const { request } = await convertFirstRequest(readRepro('i7-anonymousSibling.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(request))).to.equal(SIBLING_TARGET);
      });

      it('expands three levels of nested anonymous types in the request and the example', async function() {
        const { request } = await convertFirstRequest(buildWsdl(THREE_LEVELS), requestType);
        expect(getBodyContent(getRequestBody(request))).to.equal(THREE_LEVELS_TARGET);
        expect(getBodyContent(getExamples(request)[0].body)).to.equal(THREE_LEVELS_TARGET);
      });

      it('writes the repeated anonymous child of a wrapper twice, each with its content', async function() {
        const { request } = await convertFirstRequest(readRepro('i7-repeatedAnonymousChild.wsdl'), requestType);
        expect(getBodyContent(getRequestBody(request))).to.equal(REPEATED_CHILD_TARGET);
      });

      it('fully expands an anonymous child that has the name of its ancestors', async function() {
        const { request } = await convertFirstRequest(buildWsdl(SAME_NAME), requestType);
        expect(getBodyContent(getRequestBody(request))).to.equal(SAME_NAME_TARGET);
      });

      it('still cuts recursion through a named type', async function() {
        const start = Date.now(),
          { request } = await convertFirstRequest(buildWsdl(NAMED_RECURSION), requestType);
        expect(Date.now() - start).to.be.below(5000);
        expect(getBodyContent(getRequestBody(request))).to.include('<tns:label>string</tns:label>');
      });
    });
  });

  it('reports no warning for the repro in SOAP mode', async function() {
    const { result } = await convertFirstRequest(readRepro('i7.wsdl'), 'SOAP');
    expect(result.warnings).to.deep.equal([]);
  });
});

describe('Generation fix 7: ElementResolver tracks recursion only for typed elements', function() {

  it('resolves the elements of the recursive corpus fixture, cutting each named or reference cycle', function() {
    const content = fs.readFileSync(path.join(CORPUS_DIR, 'xsd-recursive.wsdl'), 'utf8'),
      elements = {},
      leaf = (name, type) => { return { name, type, children: [] }; };
    getResolvedElements(content).forEach((element) => { elements[element.name] = shape(element); });

    expect(elements.node).to.deep.equal({ name: 'node', type: 'complex', children: [
      leaf('value', 'string'), leaf('child', 'Node')] });
    expect(elements.a).to.deep.equal({ name: 'a', type: 'complex', children: [
      { name: 'b', type: 'B', children: [{ name: 'a', type: 'A', children: [leaf('b', 'B')] }] }] });
    expect(elements.tree).to.deep.equal({ name: 'tree', type: 'complex', children: [leaf('kid', 'TreeNode')] });
    expect(elements.grouped).to.deep.equal({ name: 'grouped', type: 'complex', children: [
      { name: 'r:Rec', type: 'Rec', children: [leaf('leaf', 'string'),
        { name: 'again', type: 'GroupHolder', children: [leaf('r:Rec', 'Rec')] }] }] });
    expect(elements.anon).to.deep.equal({ name: 'anon', type: 'complex', children: [leaf('label', 'string'),
      { name: 'r:anon', type: 'anon', children: [leaf('label', 'string'), leaf('r:anon', 'error')] }] });
    expect(elements.cyclicGroup).to.deep.equal({ name: 'cyclicGroup', type: 'complex', children: [
      { name: 'r:G1', type: 'G1', children: [{ name: 'r:G2', type: 'G2', children: [leaf('r:G1', 'G1')] }] }] });
  });

  it('keeps the children of anonymous elements nested in the same namespace', function() {
    const allElements = {
      simpleTypeElements: [],
      complexTypeElements: [],
      elements: [{ name: 'Order', type: 'complex', namespace: NAMESPACE, children: [
        { name: 'customer', namespace: NAMESPACE, children: [
          { name: 'address', namespace: NAMESPACE, children: [
            { name: 'city', type: 'string', namespace: NAMESPACE, children: [] }] }] }] }]
    };
    new ElementResolver(allElements).resolveAll();
    expect(shape(allElements.elements[0])).to.deep.equal({ name: 'Order', type: 'complex', children: [
      { name: 'customer', type: undefined, children: [
        { name: 'address', type: undefined, children: [{ name: 'city', type: 'string', children: [] }] }] }] });
  });

  it('terminates on a named type that recurs through an anonymous level', function() {
    const allElements = {
      simpleTypeElements: [],
      complexTypeElements: [{ name: 'Node', type: 'complex', namespace: NAMESPACE, children: [
        { name: 'label', type: 'string', namespace: NAMESPACE, children: [] },
        { name: 'wrap', namespace: NAMESPACE, children: [
          { name: 'next', type: 'error', originalType: 'Node', namespace: NAMESPACE, children: [] }] }] }],
      elements: [{ name: 'Root', type: 'error', originalType: 'Node', namespace: NAMESPACE, children: [] }]
    };
    new ElementResolver(allElements).resolveAll();
    expect(shape(allElements.elements[0])).to.deep.equal({ name: 'Root', type: 'Node', children: [
      { name: 'label', type: 'string', children: [] },
      { name: 'wrap', type: undefined, children: [{ name: 'next', type: 'Node', children: [
        { name: 'label', type: 'string', children: [] },
        { name: 'wrap', type: undefined, children: [{ name: 'next', type: 'error', children: [] }] }] }] }] });
  });
});
