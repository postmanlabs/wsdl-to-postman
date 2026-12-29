const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  { WsdlInformationService11 } = require('../../../lib/WsdlInformationService11'),
  { Log } = require('../../../lib/WSDLObject'),
  { XMLParser } = require('../../../lib/XMLParser'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  {
    convertFolder,
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getAllCases
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  USER_SPEC_DIR = path.join(__dirname, '../../data/generationFixes/userSpec'),
  VALID_WSDLS11_DIR = path.join(__dirname, '../../data/validWSDLs11'),
  EDITED = fs.readFileSync(path.join(USER_SPEC_DIR, 'edited.wsdl'), 'utf8'),
  // The HTTP GET and HTTP POST bindings of these valid definitions lose their portType.
  TEXAS_HTTP_GET_RENAMED = fs.readFileSync(path.join(VALID_WSDLS11_DIR, 'TexasGeocoderService_V04_01.wsdl'), 'utf8')
    .replace('<wsdl:portType name="GeocoderService_V04_01HttpGet">',
      '<wsdl:portType name="GeocoderHttpGetRenamed">'),
  TEMPCONVERT_HTTP_POST_RENAMED = fs.readFileSync(path.join(VALID_WSDLS11_DIR, 'temperatureConverter.wsdl'), 'utf8')
    .replace('<wsdl:portType name="TempConvertHttpPost">', '<wsdl:portType name="TempConvertHttpPostRenamed">'),
  // root.wsdl imports urn:defs from defs.wsdl, which defines EchoPortType.
  DEFS_WSDL = readRepro('i30-base.wsdl').replace(/<binding[\s\S]*<\/service>/, '')
    .replace(/urn:echo/g, 'urn:defs'),
  ROOT_WSDL = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
  xmlns:defs="urn:defs" xmlns:tns="urn:svc" targetNamespace="urn:svc" name="Svc">
  <import namespace="urn:defs" location="defs.wsdl"/>
  <binding name="EchoBinding" type="defs:EchoPortType">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <operation name="Echo"><soap:operation soapAction="urn:echo#Echo"/>
      <input><soap:body use="literal"/></input><output><soap:body use="literal"/></output></operation>
  </binding>
  <service name="EchoService">
    <port name="EchoPort" binding="tns:EchoBinding"><soap:address location="http://localhost:8080/echo"/></port>
  </service>
</definitions>`,
  // The request a binding operation gets when its portType operation is not found, before and after this issue.
  EMPTY_ENVELOPE = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body/>\n' +
    '</soap:Envelope>\n',
  PORTTYPE_NOT_FOUND_A = {
    code: 'PORTTYPE_NOT_FOUND',
    message: 'Binding "EchoBinding" references portType "tns:EchoPortTypeX", which is not defined. Defined ' +
      'portTypes: EchoPortType. Its requests have no body and no examples.',
    binding: 'EchoBinding',
    portType: 'tns:EchoPortTypeX'
  },
  PORTTYPE_OPERATION_NOT_FOUND_B = {
    code: 'PORTTYPE_OPERATION_NOT_FOUND',
    message: 'Binding "EchoBinding" has operation "Echo", but portType "EchoPortType" has no operation with that ' +
      'name. portType operations: EchoX. The request has no body and no examples.',
    binding: 'EchoBinding',
    portType: 'EchoPortType',
    operation: 'Echo'
  },
  // The definitions whose bindings reference a portType or portType operation that is not defined, on purpose.
  KNOWN_BROKEN = [
    'corpus/axis1-import1.wsdl',
    'repros/i30-editedStep2.wsdl',
    'repros/i30-httpGet.wsdl',
    'repros/i30-operationMissing.wsdl',
    'repros/i30-twoPorts.wsdl',
    'repros/i30.wsdl',
    'userSpec/edited.wsdl'
  ];

/**
 * Returns a copy of a collection without its generated ids, so two conversions can be compared
 * @param {object} value the collection or one of its values
 * @returns {object} the copy
 */
function withoutIds(value) {
  if (Array.isArray(value)) {
    return value.map(withoutIds);
  }
  if (value && typeof value === 'object') {
    return Object.keys(value).filter((key) => { return key !== 'id' && key !== '_postman_id'; })
      .reduce((copy, key) => {
        copy[key] = withoutIds(value[key]);
        return copy;
      }, {});
  }
  return value;
}

/**
 * Converts a WSDL and returns its result, collection and requests
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, collection, requests }
 */
async function convert(content, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    collection = getCollection(result);
  return { result, collection, requests: getRequests(collection) };
}

/**
 * Returns the request of a collection with a name
 * @param {Array} requests the requests
 * @param {string} name the request name
 * @returns {object} the request
 */
function getRequest(requests, name) {
  const found = requests.filter((request) => { return request.name === name; });
  expect(found, name).to.have.length(1);
  return found[0];
}

/**
 * Returns the PORTTYPE_* warnings of a conversion result
 * @param {object} result the conversion result
 * @returns {Array} the warnings
 */
function getPortTypeWarnings(result) {
  return (result.warnings || []).filter((warning) => { return warning.code.startsWith('PORTTYPE'); });
}

describe('Issue 30: a binding whose portType is not defined', function() {
  it('reports PORTTYPE_NOT_FOUND and keeps the request (SOAP)', async function() {
    const { result, requests } = await convert(readRepro('i30.wsdl'), 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_NOT_FOUND_A]);
    expect(requests).to.have.length(1);
    expect(requests[0].name).to.equal('Echo');
    expect(requests[0].action).to.equal('urn:echo#Echo');
    expect(requests[0].url).to.equal('{{EchoPortBaseUrl}}/echo');
  });

  MODES.forEach((requestType) => {
    it(`keeps today's empty body and no examples (${requestType})`, async function() {
      const { requests, collection } = await convert(readRepro('i30.wsdl'), requestType);
      expect(getRequestBody(requests[0])).to.equal(EMPTY_ENVELOPE);
      expect(getExamples(requests[0])).to.deep.equal([]);
      // Diagnostics never go into a description.
      expect(JSON.stringify(collection)).to.not.include('portType');
    });

    it(`only the broken reference changes the request, which the valid definition fills (${requestType})`,
      async function() {
        const { requests } = await convert(readRepro('i30-base.wsdl'), requestType),
          request = getRequest(requests, 'Echo');
        expect(getRequestBody(request)).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
        expect(getExamples(request).map((example) => { return example.name; })).to.deep.equal(['Echo response']);
      });

    it(`gives the same collection as a missing portType operation (${requestType})`, async function() {
      const variantA = await convert(readRepro('i30.wsdl'), requestType),
        variantB = await convert(readRepro('i30-operationMissing.wsdl'), requestType);
      expect(withoutIds(variantB.collection)).to.deep.equal(withoutIds(variantA.collection));
    });
  });

  it('has no warnings in HTTP mode', async function() {
    const { result } = await convert(readRepro('i30.wsdl'), 'HTTP');
    expect(result).to.not.have.property('warnings');
  });

  it('is reported once when several ports share the broken binding (SOAP)', async function() {
    const { result } = await convert(readRepro('i30-twoPorts.wsdl'), 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_NOT_FOUND_A]);
  });

  it('is reported once for a binding with several operations: the edited user spec (SOAP)', async function() {
    const { result, requests } = await convert(EDITED, 'SOAP');
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_NOT_FOUND',
      message: 'Binding "DocumentSoapBinding" references portType "tns:DocumentPortType", which is not defined. ' +
        'Defined portTypes: DocumentPortTypes. Its requests have no body and no examples.',
      binding: 'DocumentSoapBinding',
      portType: 'tns:DocumentPortType'
    }]);
    expect(requests.map((request) => { return request.name; }))
      .to.deep.equal(['UploadDocument', 'DownloadDocument', 'UploadDocumentMtom']);
  });

  MODES.forEach((requestType) => {
    it(`keeps the edited user spec's requests with empty bodies and no examples (${requestType})`, async function() {
      const { requests } = await convert(EDITED, requestType);
      expect(requests).to.have.length(3);
      requests.forEach((request) => {
        expect(getRequestBody(request), request.name).to.equal(EMPTY_ENVELOPE);
        expect(getExamples(request), request.name).to.deep.equal([]);
      });
    });
  });

  it('names the wsdl:import the portType was expected from: axis1-import1 (SOAP)', async function() {
    const { result } = await convertCorpus('axis1-import1.wsdl', { requestType: 'SOAP' });
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_NOT_FOUND',
      message: 'Binding "SoapInteropImport1Binding" references portType "wsdlns1:SoapInteropImport1PortType", which ' +
        'is not defined. Defined portTypes: none. Its requests have no body and no examples. It is expected from ' +
        'wsdl:import location="imported/import1B.wsdl", which was not loaded.',
      binding: 'SoapInteropImport1Binding',
      portType: 'wsdlns1:SoapInteropImport1PortType'
    }]);
    expect(result.warnings[0].message).to.include('imported/import1B.wsdl');
    expect(getRequestBody(getRequests(getCollection(result))[0])).to.equal(EMPTY_ENVELOPE);
  });

  it('gives no import hint when no wsdl:import has the namespace of the QName (SOAP)', async function() {
    const content = readRepro('i30.wsdl').replace('<types>',
        '<import namespace="urn:other" location="other.wsdl"/>\n  <types>'),
      { result } = await convert(content, 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_NOT_FOUND_A]);
  });

  it('names an import of the namespace bound on the binding itself (SOAP)', async function() {
    const content = readRepro('i30.wsdl')
        .replace('<types>', '<import namespace="urn:imported" location="pt.wsdl"/>\n  <types>')
        .replace('<binding name="EchoBinding" type="tns:EchoPortTypeX">',
          '<binding name="EchoBinding" xmlns:imp="urn:imported" type="imp:EchoPortTypeX">'),
      { result } = await convert(content, 'SOAP');
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_NOT_FOUND',
      message: 'Binding "EchoBinding" references portType "imp:EchoPortTypeX", which is not defined. Defined ' +
        'portTypes: EchoPortType. Its requests have no body and no examples. It is expected from wsdl:import ' +
        'location="pt.wsdl", which was not loaded.',
      binding: 'EchoBinding',
      portType: 'imp:EchoPortTypeX'
    }]);
  });

  it('gives no import hint for a wsdl:import without a location (SOAP)', async function() {
    const content = readRepro('i30.wsdl').replace('<types>', '<import namespace="urn:echo"/>\n  <types>'),
      { result } = await convert(content, 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_NOT_FOUND_A]);
  });

  it('names the wsdl:import of a folder whose file is missing (SOAP)', async function() {
    const { result } = await convertFolder([{ fileName: '/root.wsdl', content: ROOT_WSDL },
      { fileName: '/other.xsd', content: '<?xml version="1.0"?>' +
        '<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:x"/>' }]);
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_NOT_FOUND',
      message: 'Binding "EchoBinding" references portType "defs:EchoPortType", which is not defined. Defined ' +
        'portTypes: none. Its requests have no body and no examples. It is expected from wsdl:import ' +
        'location="defs.wsdl", which was not loaded.',
      binding: 'EchoBinding',
      portType: 'defs:EchoPortType'
    }]);
  });

  it('gives no import hint when the wsdl:import was loaded (SOAP)', async function() {
    const { result } = await convertFolder([
      { fileName: '/root.wsdl', content: ROOT_WSDL.replace('type="defs:EchoPortType"', 'type="defs:EchoPortTypeX"') },
      { fileName: '/defs.wsdl', content: DEFS_WSDL }]);
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_NOT_FOUND',
      message: 'Binding "EchoBinding" references portType "defs:EchoPortTypeX", which is not defined. Defined ' +
        'portTypes: EchoPortType. Its requests have no body and no examples.',
      binding: 'EchoBinding',
      portType: 'defs:EchoPortTypeX'
    }]);
  });

  MODES.forEach((requestType) => {
    it(`resolves the portType of a loaded wsdl:import without warnings (${requestType})`, async function() {
      const { result } = await convertFolder([{ fileName: '/root.wsdl', content: ROOT_WSDL },
          { fileName: '/defs.wsdl', content: DEFS_WSDL }], { requestType }),
        request = getRequests(getCollection(result))[0];
      expect(getRequestBody(request)).to.include('EchoRequest xmlns:');
      expect(result.warnings || []).to.deep.equal([]);
    });
  });
});

describe('Issue 30: an HTTP binding whose portType is not defined', function() {
  MODES.forEach((requestType) => {
    it(`keeps an HTTP GET request, with a URL without parameters (${requestType})`, async function() {
      const { result, requests } = await convert(readRepro('i30-httpGet.wsdl'), requestType),
        url = requests[0].$kind ? requests[0].url : requests[0].request.url;
      expect(requests.map((request) => { return request.name; })).to.deep.equal(['Echo']);
      expect(JSON.stringify(url)).to.not.include('?').and.to.not.include('text=');
      if (requestType === 'SOAP') {
        expect(result.warnings).to.deep.equal([{
          code: 'PORTTYPE_NOT_FOUND',
          message: 'Binding "EchoHttpBinding" references portType "tns:EchoPortTypeX", which is not defined. ' +
            'Defined portTypes: EchoPortType. Its requests have no body and no examples.',
          binding: 'EchoHttpBinding',
          portType: 'tns:EchoPortTypeX'
        }]);
      }
    });

    it(`keeps the requests of every binding of TexasGeocoder with its HttpGet portType renamed (${requestType})`,
      async function() {
        const { result, requests } = await convert(TEXAS_HTTP_GET_RENAMED, requestType);
        expect(requests).to.have.length(16);
        if (requestType === 'SOAP') {
          expect(getPortTypeWarnings(result).map((warning) => { return [warning.code, warning.binding]; }))
            .to.deep.equal([['PORTTYPE_NOT_FOUND', 'GeocoderService_V04_01HttpGet']]);
        }
      });
  });

  /**
   * Converts a definition in HTTP mode and validates its requests, the HTTP GET ones with an extra query parameter
   * @param {string} content the WSDL text
   * @returns {Promise<object>} the validation result
   */
  function validate(content) {
    return new Promise((resolve, reject) => {
      const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
        { requestType: 'HTTP', showMissingInSchemaErrors: true });
      schemaPack.mergeAndValidate(() => {
        schemaPack.convert((convertError, conversion) => {
          if (convertError) {
            return reject(convertError);
          }
          const items = getRequests(getCollection(conversion));
          items.forEach((item) => {
            if (item.request.method === 'GET') {
              item.request.url.query = [{ key: 'x', value: '1' }];
            }
          });
          try {
            schemaPack.validateTransaction(items, (error, result) => {
              return error ? reject(error) : resolve(result);
            });
          }
          catch (error) {
            reject(error);
          }
        });
      });
    });
  }

  it('validates HTTP GET requests whose operation has no portType as operations without parameters', async function() {
    const result = await validate(TEXAS_HTTP_GET_RENAMED),
      getEndpoints = [].concat(...Object.values(result.requests).map((request) => { return request.endpoints; }))
        .filter((endpoint) => { return endpoint.endpoint.startsWith('GET '); });
    expect(getEndpoints).to.have.length(4);
    getEndpoints.forEach((endpoint) => {
      expect(endpoint.mismatches.map((mismatch) => { return mismatch.reason; }), endpoint.endpoint)
        .to.deep.equal(['The query parameter x was not found in the schema']);
    });
  });

  it('validates HTTP POST form requests whose operation has no portType', async function() {
    const result = await validate(TEMPCONVERT_HTTP_POST_RENAMED),
      endpoints = [].concat(...Object.values(result.requests).map((request) => { return request.endpoints; }));
    expect(endpoints.some((endpoint) => { return endpoint.endpoint.includes('HTTP'); })).to.equal(true);
    endpoints.forEach((endpoint) => {
      expect(endpoint.mismatches, endpoint.endpoint).to.deep.equal([]);
    });
  });
});

describe('Issue 30: a binding operation that its portType does not define', function() {
  it('reports PORTTYPE_OPERATION_NOT_FOUND (SOAP)', async function() {
    const { result, requests } = await convert(readRepro('i30-operationMissing.wsdl'), 'SOAP');
    expect(result.warnings).to.deep.equal([PORTTYPE_OPERATION_NOT_FOUND_B]);
    expect(result.warnings.some((warning) => {
      return warning.code === 'PORTTYPE_OPERATION_NOT_FOUND' && warning.operation === 'Echo' &&
        (/EchoX/).test(warning.message);
    })).to.equal(true);
    expect(requests[0].name).to.equal('Echo');
    expect(requests[0].action).to.equal('urn:echo#Echo');
  });

  it('reports the operation once the edited spec\'s binding@type is fixed (SOAP)', async function() {
    const { result } = await convert(readRepro('i30-editedStep2.wsdl'), 'SOAP');
    expect(result.warnings).to.deep.equal([{
      code: 'PORTTYPE_OPERATION_NOT_FOUND',
      message: 'Binding "DocumentSoapBinding" has operation "UploadDocument", but portType "DocumentPortTypes" has ' +
        'no operation with that name. portType operations: UploadDocuments, DownloadDocument, UploadDocumentMtom. ' +
        'The request has no body and no examples.',
      binding: 'DocumentSoapBinding',
      portType: 'DocumentPortTypes',
      operation: 'UploadDocument'
    }]);
  });

  MODES.forEach((requestType) => {
    it(`gives the other operations of the fixed edited spec their bodies (${requestType})`, async function() {
      const { requests } = await convert(readRepro('i30-editedStep2.wsdl'), requestType),
        upload = getRequest(requests, 'UploadDocument'),
        download = getRequest(requests, 'DownloadDocument'),
        mtom = getRequest(requests, 'UploadDocumentMtom');
      expect(getRequestBody(upload)).to.equal(EMPTY_ENVELOPE);
      expect(getExamples(upload)).to.deep.equal([]);
      expect(getRequestBody(download)).to.include('DocumentId');
      expect(getExamples(download)).to.not.be.empty;
      expect(getRequestBody(mtom)).to.include('UploadDocumentMtomRequest');
    });
  });
});

describe('Issue 30: getAbstractOperationByName', function() {
  const content = readRepro('i30-base.wsdl'),
    parsedXml = new XMLParser().parseToObject(content),
    binding = parsedXml.definitions.binding;

  it('returns the portType operation without logging when it resolves', function() {
    const log = new Log(),
      operation = new WsdlInformationService11().getAbstractOperationByName('tns:EchoPortType', 'Echo', parsedXml,
        '', { binding, log });
    expect(operation['@_name']).to.equal('Echo');
    expect(log.warnings).to.deep.equal([]);
  });

  it('returns {} for an unresolved portType or operation without a log, as before', function() {
    const informationService = new WsdlInformationService11();
    expect(informationService.getAbstractOperationByName('tns:Missing', 'Echo', parsedXml, '')).to.deep.equal({});
    expect(informationService.getAbstractOperationByName('tns:EchoPortType', 'Missing', parsedXml, ''))
      .to.deep.equal({});
  });

  it('takes the first of several portType operations with the binding operation\'s name', function() {
    const overloaded = new XMLParser().parseToObject(content.replace('</portType>',
        '<operation name="Echo"><input message="tns:EchoOut"/></operation></portType>')),
      log = new Log(),
      operation = new WsdlInformationService11().getAbstractOperationByName('tns:EchoPortType', 'Echo', overloaded,
        '', { binding: overloaded.definitions.binding, log });
    expect(operation.input['@_message']).to.equal('tns:EchoIn');
    expect(log.warnings).to.deep.equal([]);
  });
});

describe('Issue 30: getAbstractDefinitionName', function() {
  const informationService = new WsdlInformationService11();

  it('strips the prefix of the target namespace', function() {
    expect(informationService.getAbstractDefinitionName({ '@_type': 'wsdlns:PT' }, { key: 'wsdlns' }))
      .to.equal('PT');
    expect(informationService.getAbstractDefinitionName({ '@_type': 'tns:PT' }, undefined)).to.equal('PT');
  });

  it('strips the prefix only at the start of the QName', function() {
    expect(informationService.getAbstractDefinitionName({ '@_type': 'tns:PT' }, { key: 'ns' })).to.equal('tns:PT');
    expect(informationService.getAbstractDefinitionName({ '@_type': 'mytns:PT' }, undefined)).to.equal('mytns:PT');
  });

  MODES.forEach((requestType) => {
    it(`resolves a portType whose prefix ends with that of the target namespace (${requestType})`, async function() {
      const content = readRepro('i30-base.wsdl').replace('type="tns:EchoPortType"',
          'xmlns:mytns="urn:echo" type="mytns:EchoPortType"'),
        { result, requests } = await convert(content, requestType);
      expect(getRequestBody(requests[0])).to.include('<tns:EchoRequest xmlns:tns="urn:echo">');
      if (requestType === 'SOAP') {
        expect(result.warnings).to.deep.equal([]);
      }
    });
  });
});

describe('Issue 30: valid definitions have no PORTTYPE_* warnings', function() {
  // Every corpus fixture, repro and validWSDLs11 file is converted, which takes longer than the default 2 seconds.
  // eslint-disable-next-line no-invalid-this
  this.timeout(180000);

  it('base, hello_world and the wcf and imports folders (SOAP)', async function() {
    const conversions = [
      await convert(readRepro('i30-base.wsdl'), 'SOAP'),
      await convertCorpus('hello_world.wsdl', { requestType: 'SOAP' }),
      await convertCorpus('wcf', { requestType: 'SOAP', rootFileName: 'tempuri.org.wsdl' }),
      await convertCorpus('imports', { requestType: 'SOAP' })
    ];
    conversions.forEach(({ result }) => {
      expect(result.warnings.some((warning) => { return warning.code.startsWith('PORTTYPE'); })).to.equal(false);
    });
  });

  it('only the known broken definitions of the corpus, repros, user specs and validWSDLs11 (SOAP)', async function() {
    const cases = getAllCases(),
      reported = [];
    ['user.wsdl', 'edited.wsdl'].forEach((file) => {
      cases.push({ name: 'userSpec/' + file, convert: (options) => {
        return convertWsdl(fs.readFileSync(path.join(USER_SPEC_DIR, file), 'utf8'), options);
      } });
    });
    fs.readdirSync(VALID_WSDLS11_DIR).filter((file) => { return file.endsWith('.wsdl'); }).forEach((file) => {
      cases.push({ name: 'validWSDLs11/' + file, convert: (options) => {
        return convertWsdl(fs.readFileSync(path.join(VALID_WSDLS11_DIR, file), 'utf8'), options);
      } });
    });
    for (const testCase of cases) {
      let conversion;
      try {
        conversion = await testCase.convert({ requestType: 'SOAP' });
      }
      catch (error) {
        // A definition the converter rejects has no warnings to check.
        continue;
      }
      if (conversion.result && getPortTypeWarnings(conversion.result).length > 0) {
        reported.push(testCase.name);
      }
    }
    expect(cases.length).to.be.above(200);
    expect(reported.sort()).to.deep.equal(KNOWN_BROKEN);
  });
});
