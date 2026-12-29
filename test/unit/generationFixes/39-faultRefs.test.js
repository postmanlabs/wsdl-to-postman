const expect = require('chai').expect,
  path = require('path'),
  {
    REPROS_DIR,
    convertFolder,
    readFolder,
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getExamples,
    validateConversion
  } = require('./helpers'),
  { WsdlInformationService20 } = require('../../../lib/WsdlInformationService20'),
  MODES = ['SOAP', 'HTTP'],
  MISSING_GREET_ERROR = '<tns:greetError xmlns:tns="urn:acme">The element or type could not be found tns:greetError' +
    '</tns:greetError>',
  ELEMENT_NOT_FOUND = {
    code: 'ELEMENT_NOT_FOUND',
    message: 'The element greetError in the fault of operation greet could not be resolved from the schema ' +
      '(tns:greetError), so the generated XML contains a placeholder.',
    operation: 'greet',
    binding: 'greeterSoap',
    part: 'fault',
    element: 'greetError'
  },
  HTTP_BINDING = ['type="http://www.w3.org/ns/wsdl/soap"', 'type="http://www.w3.org/ns/wsdl/http" ' +
    'xmlns:whttp="http://www.w3.org/ns/wsdl/http" whttp:methodDefault="POST"'];

/**
 * Converts a WSDL and returns its requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { status, result, collection, requests }
 */
async function convert(content, requestType) {
  const { status, result } = await convertWsdl(content, { requestType }),
    collection = getCollection(result);
  return { status, result, collection, requests: getRequests(collection) };
}

/**
 * Returns the names of the examples of a request
 * @param {object} request the request item
 * @returns {Array} the example names
 */
function getExampleNames(request) {
  return getExamples(request).map((example) => { return example.name; });
}

/**
 * Builds the SOAP 1.1 fault envelope the converter writes for a fault element
 * @param {string} name the local name of the fault element
 * @param {string} detail the fault element as written
 * @returns {string} the envelope
 */
function soap11Fault(name, detail) {
  return '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body>\n' +
    '    <soap:Fault>\n' +
    '      <faultcode>soap:Server</faultcode>\n' +
    `      <faultstring>${name} fault</faultstring>\n` +
    '      <detail>\n' +
    `        ${detail}\n` +
    '      </detail>\n' +
    '    </soap:Fault>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n';
}

describe('Issue 39: WSDL 2.0 outfaults', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('gives one fault example per outfault, in document order', async function () {
        const { status, result, requests } = await convert(readRepro('i39.wsdl'), requestType),
          [greet] = requests,
          examples = getExamples(greet);
        expect(status.result).to.equal(true);
        expect(getExampleNames(greet)).to.deep.equal(['greet response', 'greet fault - badName', 'greet fault - busy']);
        expect(examples.map((example) => { return example.statusCode; })).to.deep.equal([200, 500, 500]);
        if (requestType === 'SOAP') {
          expect(examples[1].raw.response.statusText).to.equal('Internal Server Error');
          expect(examples[1].body).to.equal(soap11Fault('badName',
            '<tns:badName xmlns:tns="urn:acme">string</tns:badName>'));
          expect(examples[2].body).to.equal(soap11Fault('busy', '<tns:busy xmlns:tns="urn:acme">string</tns:busy>'));
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          // v2.1 fault examples put the fault element directly in the Body (pre-existing).
          expect(examples[1].body).to.include('<tns:badName xmlns:tns="urn:acme">string</tns:badName>');
          expect(examples[2].body).to.include('<tns:busy xmlns:tns="urn:acme">string</tns:busy>');
        }
      });

      it('an undeclared fault element gets a placeholder example and an ELEMENT_NOT_FOUND warning', async function () {
        const { status, result, collection, requests } = await convert(readRepro('i39-missingElement.wsdl'),
            requestType),
          [greet] = requests,
          examples = getExamples(greet);
        expect(status.result).to.equal(true);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getExampleNames(greet)).to.deep.equal(['greet response', 'greet fault - greetError']);
        expect(examples[1].statusCode).to.equal(500);
        expect(JSON.stringify(collection)).to.not.include('ELEMENT_NOT_FOUND');
        expect(JSON.stringify(collection)).to.not.include('could not be resolved');
        if (requestType === 'SOAP') {
          // The binding has no wsoap:version, so the fault is SOAP 1.2 (issue 38).
          expect(examples[1].body).to.include('<soap12:Detail>\n        ' + MISSING_GREET_ERROR +
            '\n      </soap12:Detail>');
          expect(result.warnings).to.deep.equal([ELEMENT_NOT_FOUND]);
          const soap11 = await convert(readRepro('i39-missingElement.wsdl')
            .replace('wsoap:protocol=', 'wsoap:version="1.1" wsoap:protocol='), requestType);
          expect(getExamples(soap11.requests[0])[1].body).to.equal(soap11Fault('greetError', MISSING_GREET_ERROR));
          expect(soap11.result.warnings).to.deep.equal([ELEMENT_NOT_FOUND]);
        }
        else {
          expect(examples[1].body).to.include(MISSING_GREET_ERROR);
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('dedupes fault references, skips content models and infaults, and inherits faults', async function () {
        const { result, requests } = await convert(readRepro('i39-variants.wsdl'), requestType),
          [greet, ask] = requests;
        // missingFault is undeclared, busyFault is declared on the extended interface and referenced twice,
        // #any/#none/#other/no element name no detail element, noSuchFault is no fault.
        expect(getExampleNames(greet)).to.deep.equal(['greet fault - missing', 'greet fault - busy',
          'greet fault - badName', 'greet fault - noSuchFault']);
        expect(getExamples(greet)[0].body).to.include('<tns:missing xmlns:tns="urn:acme">The element or type ' +
          'could not be found tns:missing</tns:missing>');
        expect(getExamples(greet)[1].body).to.include('<tns:busy xmlns:tns="urn:acme">string</tns:busy>');
        expect(getExamples(greet)[3].body).to.include('<tns:noSuchFault xmlns:tns="urn:acme">The element or type ' +
          'could not be found tns:noSuchFault</tns:noSuchFault>');
        // An infault travels to the service, so it is no response example; busyFault twice is one fault.
        expect(getExampleNames(ask)).to.deep.equal(['ask response', 'ask fault - busy']);
        if (requestType === 'SOAP') {
          expect(getExamples(greet)[3].body).to.include('<soap12:Detail>\n        <tns:noSuchFault ');
          expect(result.warnings).to.deep.equal([{
            code: 'ELEMENT_NOT_FOUND',
            message: 'The element missing in the fault of operation greet could not be resolved from the schema ' +
              '(tns:missing), so the generated XML contains a placeholder.',
            operation: 'greet',
            binding: 'greeterSoap',
            part: 'fault',
            element: 'missing'
          }, {
            code: 'INTERFACE_FAULT_NOT_FOUND',
            message: 'Operation "greet" of interface "greeter" has an outfault that references fault ' +
              '"tns:noSuchFault", which is not defined. Defined faults: badNameFault, noneFault, otherFault, ' +
              'bareFault, rejectedFault, missingFault, busyFault, anyFault. Its fault example\'s detail holds a ' +
              'placeholder.',
            binding: 'greeterSoap',
            interface: 'greeter',
            operation: 'greet',
            fault: 'tns:noSuchFault'
          }]);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('an outfault ref resolves in the namespace of its prefix', async function () {
        const { result } = await convertFolder(readFolder(path.join(REPROS_DIR, 'i39-namespaces'), 'root.wsdl'),
            { requestType }),
          [greet] = getRequests(getCollection(result));
        // b:f is base's fault (greeting), tns:f greeter's (greet); x:f names another namespace, so greeter's f is used.
        expect(getExampleNames(greet))
          .to.deep.equal(['greet response', 'greet fault - greeting', 'greet fault - greet']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{
            code: 'QNAME_NAMESPACE_MISMATCH',
            message: 'Operation "greet" of interface "greeter" references fault "x:f" in namespace "urn:other", but ' +
              'f is only defined in "urn:acme:iface", "urn:acme:base". It was used anyway.',
            interface: 'greeter',
            operation: 'greet',
            fault: 'x:f'
          }]);
        }
      });

      it('a single outfault still gives its example', async function () {
        const { result } = await convertCorpus('wsdl20-reservations.wsdl', { requestType }),
          [request] = getRequests(getCollection(result));
        expect(getExampleNames(request)).to.include('opCheckAvailability fault - invalidDataError');
      });

      it('an HTTP binding reports no warning for an undeclared fault or fault element', async function () {
        const content = readRepro('i39-missingElement.wsdl').replace(...HTTP_BINDING)
            .replace('<outfault ref="tns:greetFault" messageLabel="Out"/>',
              '<outfault ref="tns:greetFault" messageLabel="Out"/>' +
              '<outfault ref="tns:noSuchFault" messageLabel="Out"/>'),
          { status, result, requests } = await convert(content, requestType);
        expect(status.result).to.equal(true);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          // v2.1 keeps fault examples for HTTP bindings (pre-existing), now with the placeholder.
          expect(getExampleNames(requests[0]))
            .to.deep.equal(['greet response', 'greet fault - greetError', 'greet fault - noSuchFault']);
          expect(getExamples(requests[0])[1].body).to.include(MISSING_GREET_ERROR);
        }
      });
    });
  });

  it('validateTransaction matches the fault examples with no mismatch', async function () {
    const validate = (fileName) => {
      return validateConversion([{ fileName: '/s.wsdl', content: readRepro(fileName) }]);
    };
    expect(await validate('i39.wsdl')).to.deep.equal({
      endpoints: [{ name: 'greet', endpoint: 'POST soap greet', mismatches: [], responses: [[], [], []] }],
      missing: []
    });
    expect(await validate('i39-missingElement.wsdl')).to.deep.equal({
      endpoints: [{ name: 'greet', endpoint: 'POST soap12 greet', mismatches: [], responses: [[], []] }],
      missing: []
    });
    expect(await validate('i39-variants.wsdl')).to.deep.equal({
      endpoints: [
        { name: 'greet', endpoint: 'POST soap12 greet', mismatches: [], responses: [[], [], [], []] },
        { name: 'ask', endpoint: 'POST soap12 ask', mismatches: [], responses: [[], []] }
      ],
      missing: []
    });
    expect(await validateConversion(readFolder(path.join(REPROS_DIR, 'i39-namespaces'), 'root.wsdl'))).to.deep.equal({
      endpoints: [{ name: 'greet', endpoint: 'POST soap12 greet', mismatches: [], responses: [[], [], []] }],
      missing: []
    });
  });

  it('getElementFromInterfaceOperationFault reads every outfault of the operation', function () {
    const service = new WsdlInformationService20(),
      faults = [{ '@_name': 'a', '@_element': 'tns:A' }, { '@_name': 'b', '@_element': 'tns:B' }],
      elementA = { name: 'A' },
      operation = { outfault: [{ '@_ref': 'tns:b' }, { '@_ref': 'tns:a' }, { '@_ref': 'tns:b' }] },
      elements = service.getElementFromInterfaceOperationFault([{ fault: faults }], operation, [elementA], '',
        'outfault');
    expect(elements[0]).to.include({ name: 'B', missingReference: 'tns:B' });
    expect(elements[1]).to.equal(elementA);
    expect(elements.length).to.equal(2);
  });
});
