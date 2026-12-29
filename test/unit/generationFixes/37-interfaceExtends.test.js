const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  {
    CORPUS_DIR,
    REPROS_DIR,
    convertFolder,
    convertWsdl,
    convertCorpus,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getBodyContent,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  STOCK_FAULT_DETAIL = '<tns:stockError xmlns:tns="urn:acme">string</tns:stockError>';

/**
 * Converts a WSDL and returns its requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, requests }
 */
async function convert(content, requestType) {
  const { status, result } = await convertWsdl(content, { requestType });
  return { status, result, requests: result ? getRequests(getCollection(result)) : [] };
}

/**
 * Returns the names of the examples of a request
 * @param {object} request the request item
 * @returns {Array} the example names
 */
function getExampleNames(request) {
  return getExamples(request).map((example) => { return example.name; });
}

describe('Issue 37: WSDL 2.0 operations and faults inherited through interface/@extends', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('an inherited operation resolves its messages and the inherited fault', async function () {
        const { status, result, requests } = await convert(readRepro('i37.wsdl'), requestType),
          [getItem] = requests;
        expect(status.result).to.equal(true);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['getItem']);
        expect(getRequestBody(getItem)).to.equal('<?xml version="1.0" encoding="utf-8"?>\n' +
          '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
          '  <soap:Body>\n' +
          '    <tns:getItem xmlns:tns="urn:acme">string</tns:getItem>\n' +
          '  </soap:Body>\n' +
          '</soap:Envelope>\n');
        expect(getExampleNames(getItem)).to.deep.equal(['getItem response', 'getItem fault - stockError']);
        expect(getExamples(getItem).map((example) => { return example.statusCode; })).to.deep.equal([200, 500]);
        expect(getBodyContent(getExamples(getItem)[0].body))
          .to.equal('    <tns:item xmlns:tns="urn:acme">string</tns:item>');
        expect(getExamples(getItem)[1].body).to.include(STOCK_FAULT_DETAIL);
        if (requestType === 'SOAP') {
          expect(getItem).to.include({ $kind: 'soap-request', url: '{{epBaseUrl}}/inv', action: 'urn:acme:getItem' });
          expect(getItem.settings).to.deep.equal({ soapVersion: '1.1' });
          expect(getExamples(getItem)[1].body).to.include('<soap:Fault>');
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('an aggregate interface without operations of its own does not fail the conversion', async function () {
        const { status, result } = await convertWsdl(readRepro('i37.wsdl'), { requestType });
        expect(status.result).to.equal(true);
        expect(result.result).to.equal(true);
      });

      it('diamond inheritance gives each operation once, with its inherited fault', async function () {
        const { result } = await convertCorpus('wsdl20/inheritance.wsdl', { requestType }),
          collection = getCollection(result),
          folders = (collection.items || collection.item),
          soapRequests = getRequests(folders.find((folder) => { return folder.name === 'soapEndpoint'; })),
          byName = (name) => { return soapRequests.find((request) => { return request.name === name; }); };
        folders.forEach((folder) => {
          const names = getRequests(folder).map((request) => { return request.name; });
          expect(new Set(names).size, folder.name).to.equal(names.length);
        });
        expect(getBodyContent(getRequestBody(byName('getItem'))))
          .to.equal('    <tns:getItem xmlns:tns="urn:acme:inventory">string</tns:getItem>');
        expect(getExampleNames(byName('getItem'))).to.deep.equal(['getItem response', 'getItem fault - stockError']);
        // ping (robust-in-only) is declared on rightInterface and its outfault on baseInterface.
        expect(getExampleNames(byName('ping'))).to.deep.equal(['ping fault - stockError']);
        expect(getExamples(byName('ping'))[0].body)
          .to.include('<tns:stockError xmlns:tns="urn:acme:inventory">string</tns:stockError>');
      });

      it('an extends chain with a cycle terminates and inherits from every level', async function () {
        const { result, requests } = await convert(readRepro('i37-chain.wsdl'), requestType),
          putItem = requests[2];
        // top's own operation, then middle's, then base's getItem, which the binding lists first.
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['getItem', 'count', 'putItem']);
        expect(getExampleNames(requests[0])).to.deep.equal(['getItem response']);
        expect(getBodyContent(getRequestBody(putItem)))
          .to.equal('    <tns:putItem xmlns:tns="urn:acme">string</tns:putItem>');
        // middle's outfault references a fault of base, which middle extends.
        expect(getExampleNames(putItem)).to.deep.equal(['putItem fault - stockError']);
        expect(getExamples(putItem)[0].body).to.include(STOCK_FAULT_DETAIL);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('a cyclic extends between the bound interface and another terminates', async function () {
        const content = fs.readFileSync(path.join(CORPUS_DIR, 'wsdl20/broken.wsdl'), 'utf8')
            .replace('interface="tns:c"\n', 'interface="tns:a"\n')
            .replace('<operation ref="tns:noSuchOperation"/>', ''),
          { result, requests } = await convert(content, requestType);
        // a's own opA, then opB inherited from b, which extends a again.
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['opA', 'opB']);
        if (requestType === 'SOAP') {
          // The fixture's wsoap:version="2.0" is reported since issue 38.
          expect(result.warnings.map((warning) => { return warning.code; })).to.deep.equal(['UNKNOWN_SOAP_VERSION']);
        }
      });

      it('the broken fixture with cyclic and missing extends converts', async function () {
        const { status, result } = await convertCorpus('wsdl20/broken.wsdl', { requestType }),
          names = getRequests(getCollection(result)).map((request) => { return request.name; });
        expect(status.result).to.equal(true);
        expect(names).to.include('opC');
        if (requestType === 'SOAP') {
          // The binding, read first, reports its wsoap:version="2.0" since issue 38.
          expect(result.warnings[0].code).to.equal('UNKNOWN_SOAP_VERSION');
          expect(result.warnings[1]).to.deep.equal({
            code: 'INTERFACE_NOT_FOUND',
            message: 'Interface "c" extends interface "tns:missing", which is not defined. Defined interfaces: a, b, ' +
              'c. Nothing is inherited from it.',
            interface: 'c',
            extends: 'tns:missing'
          });
        }
      });

      it('same-named operations of interfaces in different namespaces are two operations', async function () {
        const { result } = await convertFolder(readFolder(path.join(REPROS_DIR, 'i37-namespaces'), 'root.wsdl'),
            { requestType }),
          requests = getRequests(getCollection(result));
        // The binding lists o:get, base's operation in urn:other; derived's own get is bound by default.
        // The listed one keeps its name as before, prefix included (W20-QNAME-PREFIX, next batch).
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['o:get', 'get']);
        expect(getRequestBody(requests[0])).to.include('<r:getOther xmlns:r="urn:root">string</r:getOther>');
        expect(getRequestBody(requests[1])).to.include('<r:getRoot xmlns:r="urn:root">string</r:getRoot>');
        if (requestType === 'SOAP') {
          expect(requests.map((request) => { return request.action; })).to.deep.equal(['urn:other:get', undefined]);
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('an operation redeclared by the derived interface resolves to the derived declaration', async function () {
        const content = readRepro('i37.wsdl').replace('<interface name="derived" extends="tns:base"/>',
            '<interface name="derived" extends="tns:base">\n' +
            '    <operation name="getItem"><input messageLabel="In" element="tns:item"/></operation>\n' +
            '  </interface>'),
          { requests } = await convert(content, requestType);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['getItem']);
        expect(getBodyContent(getRequestBody(requests[0])))
          .to.equal('    <tns:item xmlns:tns="urn:acme">string</tns:item>');
        expect(getExamples(requests[0])).to.deep.equal([]);
      });
    });
  });

  it('a defaulted operation whose fault has no schema element converts without a fault example', async function () {
    // #any, #none and #other name no detail element (issue 39); an undeclared one gets a placeholder example.
    for (const [element, faultExamples] of [['#any', []], ['#none', []], ['#other', []],
      ['tns:undeclared', ['b fault - undeclared']]]) {
      const content = readRepro('i37-contentModelFault.wsdl').replace('element="#any"', `element="${element}"`);
      for (const requestType of MODES) {
        const { status, requests } = await convert(content, requestType);
        expect(status.result, `${element} ${requestType}`).to.equal(true);
        expect(requests.map((request) => { return [request.name, getExampleNames(request)]; }),
          `${element} ${requestType}`).to.deep.equal([['a', ['a response']], ['b', ['b response', ...faultExamples]]]);
      }
    }
  });

  it('reports an extends or interface QName whose prefix names another namespace', async function () {
    const content = readRepro('i37.wsdl').replace('xmlns:tns="urn:acme"', 'xmlns:tns="urn:acme" xmlns:x="urn:x"')
        .replace('extends="tns:base"', 'extends="x:base"')
        .replace('interface="tns:derived" type', 'interface="x:derived" type'),
      { result, requests } = await convert(content, 'SOAP');
    expect(getExampleNames(requests[0])).to.deep.equal(['getItem response', 'getItem fault - stockError']);
    expect(result.warnings).to.deep.equal([
      {
        code: 'QNAME_NAMESPACE_MISMATCH',
        message: 'Binding "derivedSoap" references interface "x:derived" in namespace "urn:x", but derived is only ' +
          'defined in "urn:acme". It was used anyway.',
        binding: 'derivedSoap',
        interface: 'x:derived'
      },
      {
        code: 'QNAME_NAMESPACE_MISMATCH',
        message: 'Interface "derived" extends interface "x:base" in namespace "urn:x", but base is only defined in ' +
          '"urn:acme". It was used anyway.',
        interface: 'derived',
        extends: 'x:base'
      }
    ]);
  });

  it('validateTransaction matches inherited operations and finds no mismatch', async function () {
    const repro = (fileName) => { return [{ fileName: '/s.wsdl', content: readRepro(fileName) }]; };
    expect(await validateConversion(repro('i37.wsdl'))).to.deep.equal({
      endpoints: [{ name: 'getItem', endpoint: 'POST soap getItem', mismatches: [], responses: [[], []] }],
      missing: []
    });
    expect(await validateConversion(repro('i37-chain.wsdl'))).to.deep.equal({
      endpoints: [
        { name: 'getItem', endpoint: 'POST soap getItem', mismatches: [], responses: [[]] },
        { name: 'count', endpoint: 'POST soap count', mismatches: [], responses: [[]] },
        { name: 'putItem', endpoint: 'POST soap putItem', mismatches: [], responses: [[]] }
      ],
      missing: []
    });
    expect(await validateConversion(readFolder(path.join(REPROS_DIR, 'i37-namespaces'), 'root.wsdl')))
      .to.deep.equal({
        endpoints: [
          { name: 'o:get', endpoint: 'POST soap o:get', mismatches: [], responses: [[]] },
          { name: 'get', endpoint: 'POST soap get', mismatches: [], responses: [[]] }
        ],
        missing: []
      });
  });
});
