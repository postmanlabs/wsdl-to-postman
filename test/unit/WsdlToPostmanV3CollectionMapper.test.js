const expect = require('chai').expect,
  fs = require('fs'),
  path = require('path'),
  {
    SchemaPack
  } = require('../../lib/SchemaPack'),
  {
    WsdlToPostmanV3CollectionMapper
  } = require('../../lib/WsdlToPostmanV3CollectionMapper'),
  {
    UsernameTokenInput
  } = require('../../lib/security/schemas/inputs/tokens/UsernameTokenInput'),
  {
    TransportBindingInput
  } = require('../../lib/security/schemas/inputs/transport/TransportBindingInput'),
  {
    SAMLTokenInput
  } = require('../../lib/security/schemas/inputs/tokens/SAMLTokenInput'),
  SOAP_OPTIONS = { requestType: 'SOAP' };

/**
 * Converts a fixture with requestType SOAP
 * @param {string} fixturePath path to the WSDL from the repository root
 * @param {object} options extra conversion options
 * @returns {object} the conversion result
 */
function convertFixture(fixturePath, options = {}) {
  let conversion;
  const schemaPack = new SchemaPack({
    type: 'string',
    data: fs.readFileSync(fixturePath, 'utf8')
  }, { ...SOAP_OPTIONS, ...options });
  schemaPack.convert((error, result) => {
    if (error) {
      throw error;
    }
    conversion = result;
  });
  return conversion;
}

/**
 * Returns every request of a v3 collection, whatever its folder
 * @param {object} group a collection or folder
 * @returns {Array} the requests
 */
function getRequests(group) {
  return group.items.reduce((requests, item) => {
    return requests.concat(item.$kind === 'collection' ? getRequests(item) : [item]);
  }, []);
}

describe('WsdlToPostmanV3CollectionMapper with requestType SOAP', function () {

  it('Should output a v3 collection definition', function () {
    const result = convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl');
    expect(result.result).to.equal(true);
    expect(result.output).to.have.length(1);
    expect(result.output[0].type).to.equal('collection');
    expect(result.output[0].collectionVersion).to.equal('v3');
    expect(result.output[0].data).to.have.all.keys('collection');
    expect(result.output[0].data.collection.$kind).to.equal('collection');
    expect(result.output[0].data.collection).to.not.have.property('info');
  });

  it('Should group SOAP 1.1 and 1.2 operations in one folder per port', function () {
    const collection = convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl').output[0].data.collection;
    expect(collection.items.map((folder) => { return folder.name; }))
      .to.have.members(['CalculatorSoap', 'CalculatorSoap12']);
    collection.items.forEach((folder) => {
      expect(folder.$kind).to.equal('collection');
      expect(folder.items).to.have.length(4);
    });
    expect(collection.variables).to.deep.include({ key: 'CalculatorSoapBaseUrl', value: 'http://www.dneonline.com' });
  });

  it('Should map an operation to a soap-request whose SOAPAction and Content-Type come from the runtime', function () {
    const collection = convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl').output[0].data.collection,
      soap11Folder = collection.items.find((folder) => { return folder.name === 'CalculatorSoap'; }),
      soap12Folder = collection.items.find((folder) => { return folder.name === 'CalculatorSoap12'; }),
      add11 = soap11Folder.items.find((request) => { return request.name === 'Add'; }),
      add12 = soap12Folder.items.find((request) => { return request.name === 'Add'; });

    expect(add11.$kind).to.equal('soap-request');
    expect(add11.url).to.equal('{{CalculatorSoapBaseUrl}}/calculator.asmx');
    expect(add11.action).to.equal('http://tempuri.org/Add');
    expect(add11.settings).to.deep.equal({ soapVersion: '1.1' });
    expect(add11).to.not.have.property('headers');
    expect(add11.body.content).to.include('<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">');
    expect(add11.body).to.not.have.property('attachments');

    expect(add12.settings).to.deep.equal({ soapVersion: '1.2' });
    expect(add12.body.content).to.include('<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">');
  });

  it('Should add a 200 example with the request envelope and the response envelope', function () {
    const collection = convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl').output[0].data.collection,
      requests = getRequests(collection),
      add11 = requests.find((request) => { return request.name === 'Add' && request.settings.soapVersion === '1.1'; }),
      add12 = requests.find((request) => { return request.name === 'Add' && request.settings.soapVersion === '1.2'; });

    expect(add11.examples).to.have.length(1);
    expect(add11.examples[0]).to.include({ $kind: 'soap-example', name: 'Add response' });
    expect(add11.examples[0].request.body.content).to.equal(add11.body.content);
    expect(add11.examples[0].request.action).to.equal(add11.action);
    expect(add11.examples[0].response.statusCode).to.equal(200);
    expect(add11.examples[0].response.headers)
      .to.deep.equal([{ key: 'Content-Type', value: 'text/xml; charset=utf-8' }]);
    expect(add11.examples[0].response.body.content).to.include('AddResponse');
    expect(add12.examples[0].response.headers)
      .to.deep.equal([{ key: 'Content-Type', value: 'application/soap+xml; charset=utf-8' }]);
  });

  it('Should not share objects between a request and its examples', function () {
    const requests = getRequests(
      convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl').output[0].data.collection
    );
    expect(requests[0].examples[0].request.body).to.not.equal(requests[0].body);
  });

  it('Should generate the same collection every time', function () {
    const first = convertFixture('test/data/validWSDLs11/numberConvertion.wsdl'),
      second = convertFixture('test/data/validWSDLs11/numberConvertion.wsdl');
    expect(first).to.deep.equal(second);
  });

  it('Should keep random sample values in the default HTTP output', function () {
    const fileContent = fs.readFileSync('test/data/validWSDLs11/numberConvertion.wsdl', 'utf8'),
      bodies = new Set();
    for (let attempt = 0; attempt < 5; attempt++) {
      new SchemaPack({ type: 'string', data: fileContent }, {}).convert((error, result) => {
        expect(error).to.equal(null);
        // NumberToDollars takes a decimal, which gets a random sample value.
        bodies.add(result.output[0].data.item[0].item[1].request.body.raw);
      });
    }
    expect(bodies.size).to.be.greaterThan(1);
  });

  it('Should keep the v2.1 output when requestType is HTTP or not given', function () {
    ['HTTP', undefined].forEach((requestType) => {
      new SchemaPack({
        type: 'string',
        data: fs.readFileSync('test/data/validWSDLs11/calculator-soap11and12.wsdl', 'utf8')
      }, { requestType }).convert((error, result) => {
        expect(error).to.equal(null);
        expect(result.output[0]).to.not.have.property('collectionVersion');
        expect(result.output[0].data).to.have.property('info');
        expect(result.output[0].data).to.have.property('item');
      });
    });
  });

  it('Should fail with an unsupported requestType', function () {
    new SchemaPack({
      type: 'string',
      data: fs.readFileSync('test/data/validWSDLs11/calculator-soap11and12.wsdl', 'utf8')
    }, { requestType: 'GRPC' }).convert((error) => {
      expect(error.message).to.include('Provided requestType option is not supported');
    });
  });

  it('Should keep the folder strategy option', function () {
    const collection = convertFixture('test/data/validWSDLs11/calculator-soap11and12.wsdl',
      { folderStrategy: 'No folders' }).output[0].data.collection;
    expect(collection.items).to.have.length(8);
    collection.items.forEach((item) => { expect(item.$kind).to.equal('soap-request'); });
  });

  it('Should map mime:multipartRelated parts to SwA attachment rows', function () {
    const requests = getRequests(
        convertFixture('test/data/attachments/swaPhotoService.wsdl').output[0].data.collection
      ),
      upload = requests.find((request) => { return request.name === 'UploadPhoto'; }),
      getPhoto = requests.find((request) => { return request.name === 'GetPhoto'; });

    expect(upload.settings).to.deep.equal({ soapVersion: '1.1', attachmentMode: 'swa' });
    // image/* is not a sendable type, so it is left for the runtime to infer from the file.
    expect(upload.body.attachments).to.deep.equal([
      { cid: 'photo=1@postman', contentType: 'image/jpeg' },
      { cid: 'thumbnail=2@postman' }
    ]);
    expect(getPhoto.settings).to.deep.equal({ soapVersion: '1.1' });
    expect(getPhoto.body).to.not.have.property('attachments');
  });

  it('Should put the body part straight in the envelope when the other parts are attachments', function () {
    const upload = getRequests(convertFixture('test/data/attachments/swaPhotoService.wsdl').output[0].data.collection)
      .find((request) => { return request.name === 'UploadPhoto'; });
    expect(upload.body.content).to.match(/<soap:Body>\s*<tns:UploadPhoto xmlns:tns="http:\/\/example.com\/photos">/);
    expect(upload.body.content).to.not.include('UploadPhotoRequest');
  });

  it('Should put the body part straight in the envelope in the v2.1 output too', function () {
    new SchemaPack({
      type: 'string',
      data: fs.readFileSync('test/data/attachments/swaPhotoService.wsdl', 'utf8')
    }, {}).convert((error, result) => {
      expect(error).to.equal(null);
      expect(result.output[0].data.item[0].request.body.raw)
        .to.match(/<soap:Body>\s*<tns:UploadPhoto xmlns:tns="http:\/\/example.com\/photos">/);
      expect(result.output[0].data.item[0].request.body.raw).to.not.include('UploadPhotoRequest');
    });
  });

  it('Should add a 500 example with a soap:Fault envelope for each fault', function () {
    const upload = getRequests(convertFixture('test/data/attachments/swaPhotoService.wsdl').output[0].data.collection)
        .find((request) => { return request.name === 'UploadPhoto'; }),
      fault = upload.examples.find((example) => { return example.name === 'UploadPhoto fault - UploadFault'; });

    expect(fault.response.statusCode).to.equal(500);
    expect(fault.response.statusText).to.equal('Internal Server Error');
    expect(fault.response.body.content).to.include('<soap:Fault>');
    expect(fault.response.body.content).to.include('<faultcode>soap:Server</faultcode>');
    expect(fault.response.body.content).to.match(/<detail>\s*<tns:UploadFault/);
    expect(fault.request.body.content).to.equal(upload.body.content);
    expect(fault.request.body.content).to.not.include('incorrect body message');
  });

  it('Should write a SOAP 1.2 fault with Code, Reason and Detail', function () {
    const mapper = new WsdlToPostmanV3CollectionMapper({}),
      xmlParser = new SchemaPack({ type: 'string', data: '' }, {}).xmlParser,
      envelope = mapper.getFaultEnvelope('soap12', { name: 'Broken', children: [] }, xmlParser);
    expect(envelope).to.include('<soap12:Fault>');
    expect(envelope).to.include('<soap12:Value>soap12:Receiver</soap12:Value>');
    expect(envelope).to.include('<soap12:Text xml:lang="en">Broken fault</soap12:Text>');
    expect(envelope).to.include('<soap12:Detail>');
  });

  it('Should set MTOM only on requests of a binding that references an MTOM policy', function () {
    const collection = convertFixture('test/data/attachments/mtomDocumentService.wsdl').output[0].data.collection,
      mtomFolder = collection.items.find((folder) => { return folder.name === 'DocumentMtomPort'; }),
      plainFolder = collection.items.find((folder) => { return folder.name === 'DocumentPlainPort'; });

    expect(mtomFolder.items[0].settings).to.deep.equal({ soapVersion: '1.2', attachmentMode: 'mtom' });
    expect(mtomFolder.items[0].body).to.not.have.property('attachments');
    expect(plainFolder.items[0].settings).to.deep.equal({ soapVersion: '1.1' });
  });

  it('Should turn a UsernameToken policy into ws-security auth instead of a header in the envelope', function () {
    const request = getRequests(
      convertFixture('test/data/auth/usernameToken/UsernameToken.wsdl').output[0].data.collection
    )[0];
    expect(request.auth).to.deep.equal({
      type: 'ws-security',
      credentials: [
        { key: 'username', value: '' },
        { key: 'password', value: '' },
        { key: 'passwordType', value: 'PasswordText' },
        { key: 'addNonce', value: true },
        { key: 'addCreated', value: true },
        { key: 'addTimestamp', value: false }
      ]
    });
    expect(request.body.content).to.not.include('wsse:Security');
    expect(request.body.content).to.not.include('place password here');
  });

  it('Should use PasswordDigest for a HashPassword policy', function () {
    const request = getRequests(
      convertFixture('test/data/auth/usernameToken/TimeStampNoncePwdHash.wsdl').output[0].data.collection
    )[0];
    expect(request.auth.credentials).to.deep.include({ key: 'passwordType', value: 'PasswordDigest' });
  });

  it('Should send no nonce or created for a NoPassword policy', function () {
    const request = getRequests(
      convertFixture('test/data/auth/usernameToken/NoPassword.wsdl').output[0].data.collection
    )[0];
    expect(request.auth.credentials).to.deep.include({ key: 'addNonce', value: false });
    expect(request.auth.credentials).to.deep.include({ key: 'addCreated', value: false });
  });

  it('Should keep SAML and transport binding headers in the envelope', function () {
    const saml = getRequests(
        convertFixture('test/data/auth/SAMLToken/SAMLV11Token.wsdl').output[0].data.collection
      )[0],
      transport = getRequests(
        convertFixture('test/data/validWSDLs11/usernameTokenSSL.wsdl').output[0].data.collection
      )[0];
    expect(saml).to.not.have.property('auth');
    expect(saml.body.content).to.include('saml2:Assertion');
    expect(transport).to.not.have.property('auth');
    expect(transport.body.content).to.include('wsse:Timestamp');
  });

  it('Should move a transport binding timestamp to addTimestamp when there is a UsernameToken', function () {
    const mapper = new WsdlToPostmanV3CollectionMapper({}),
      usernameToken = new UsernameTokenInput(),
      transport = new TransportBindingInput(),
      saml = new SAMLTokenInput();
    usernameToken.passwordType = 'Normal';
    transport.includeTimestamp = true;

    let split = mapper.splitSecurityPolicy({ 1: [usernameToken, transport, saml] });
    expect(split.usernameToken).to.equal(usernameToken);
    expect(split.includeTimestamp).to.equal(true);
    expect(split.envelopePolicy).to.deep.equal({ 1: [saml] });
    expect(mapper.getWSSecurityAuth(split).credentials).to.deep.include({ key: 'addTimestamp', value: true });
  });

  it('Should leave no empty wsse:Security header once the UsernameToken is moved to auth', function () {
    const mapper = new WsdlToPostmanV3CollectionMapper({}),
      usernameToken = new UsernameTokenInput();
    expect(mapper.splitSecurityPolicy({ 1: [usernameToken] }).envelopePolicy).to.deep.equal([]);
  });

  it('Should map HTTP binding operations to http-request items', function () {
    const requests = getRequests(
        convertFixture('test/data/validWSDLs11/TexasGeocoderService_V04_01HTTP.wsdl').output[0].data.collection
      ),
      httpRequests = requests.filter((request) => { return request.$kind === 'http-request'; });

    expect(httpRequests).to.not.be.empty;
    httpRequests.forEach((request) => {
      expect(request).to.have.property('method');
      expect(request).to.not.have.property('settings');
      expect(request).to.not.have.property('action');
      request.examples.forEach((example) => {
        expect(example.$kind).to.equal('http-example');
        expect(example.response.body.type).to.equal('xml');
      });
    });
  });

  it('Should convert a WSDL 2.0 definition', function () {
    const result = convertFixture('test/data/validWSDLs20/Axis2WSD20WithSecurity.wsdl'),
      requests = getRequests(result.output[0].data.collection);
    expect(result.result).to.equal(true);
    expect(requests.filter((request) => { return request.$kind === 'soap-request'; })).to.not.be.empty;
  });

  it('Should convert a multi file definition after mergeAndValidate', function (done) {
    const folderPath = path.join(__dirname, '../data/separatedFiles/W3Example'),
      files = ['stockquote.xsd', 'stockquote.wsdl', 'stockquoteservice.wsdl'].map((fileName) => {
        return {
          fileName: path.join(folderPath, fileName),
          content: fs.readFileSync(path.join(folderPath, fileName), 'utf8')
        };
      }),
      schemaPack = new SchemaPack({ type: 'folder', data: files }, SOAP_OPTIONS);

    schemaPack.mergeAndValidate((error, status) => {
      expect(error).to.equal(null);
      expect(status.result).to.equal(true);
      schemaPack.convert((convertError, result) => {
        expect(convertError).to.equal(null);
        expect(result.output[0].collectionVersion).to.equal('v3');
        expect(getRequests(result.output[0].data.collection)[0].$kind).to.equal('soap-request');
        done();
      });
    });
  });
});
