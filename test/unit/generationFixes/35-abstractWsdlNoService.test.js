const expect = require('chai').expect,
  path = require('path'),
  { SchemaPack } = require('../../../lib/SchemaPack'),
  {
    MISSING_ROOT_FILE,
    MISSING_ROOT_FILE_SEVERAL_SERVICES,
    MULTIPLE_ROOT_FILES
  } = require('../../../lib/constants/messageConstants'),
  {
    REPROS_DIR,
    convertFolder,
    convertWsdl,
    convertCorpus,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  NO_SERVICE = {
    code: 'NO_SERVICE',
    message: 'The WSDL defines no wsdl:service, so no endpoint address is known. Requests use a ' +
      '<binding name>BaseUrl variable, which must be filled in.'
  },
  NO_BINDINGS = {
    code: 'NO_BINDINGS',
    message: 'The WSDL defines no wsdl:binding, so no requests were created. Requests are generated from the ' +
      'operations of a wsdl:binding (and the wsdl:portType it binds).'
  },
  ECHO_BODY = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">\n' +
    '  <soap:Body>\n' +
    '    <tns:EchoRequest xmlns:tns="urn:echo">\n' +
    '      <tns:text>string</tns:text>\n' +
    '    </tns:EchoRequest>\n' +
    '  </soap:Body>\n' +
    '</soap:Envelope>\n';

/**
 * Returns the URL of a v3 or v2.1 request
 * @param {object} request the request item
 * @returns {string} the URL
 */
function getUrl(request) {
  if (request.$kind) {
    return request.url;
  }
  return request.request.url.raw || request.request.url.host.join('.');
}

/**
 * Returns the variables of a v3 or v2.1 collection as { key, value }
 * @param {object} collection the collection
 * @returns {Array} the variables
 */
function getVariables(collection) {
  return (collection.variables || collection.variable || []).map((variable) => {
    return { key: variable.key, value: variable.value };
  });
}

/**
 * Converts a WSDL given as a string, not a folder
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} the conversion result
 */
function convertString(content, requestType) {
  return new Promise((resolve, reject) => {
    new SchemaPack({ type: 'string', data: content }, { requestType }).convert((error, result) => {
      return error ? reject(error) : resolve(result);
    });
  });
}

describe('Issue 35: a WSDL without wsdl:service converts, and one without wsdl:binding is explained', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a lone abstract WSDL converts with the placeholder URL and NO_SERVICE (r8)', async function () {
        const { status, result } = await convertWsdl(readRepro('i35.wsdl'), { requestType }),
          collection = getCollection(result),
          [request] = getRequests(collection);
        expect(status.result).to.equal(true);
        expect(getRequests(collection)).to.have.length(1);
        expect(getUrl(request)).to.equal('{{EchoBindingBaseUrl}}');
        expect(getVariables(collection)).to.deep.equal([{ key: 'EchoBindingBaseUrl', value: '' }]);
        expect(getRequestBody(request)).to.equal(ECHO_BODY);
        expect(getExamples(request).map((example) => { return example.name; })).to.deep.equal(['Echo response']);
        if (requestType === 'SOAP') {
          expect(request.action).to.equal('urn:echo#Echo');
          expect(result.warnings).to.deep.equal([NO_SERVICE]);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('the same WSDL given as a string gets the same URL', async function () {
        const result = await convertString(readRepro('i35.wsdl'), requestType),
          [request] = getRequests(getCollection(result));
        expect(getUrl(request)).to.equal('{{EchoBindingBaseUrl}}');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([NO_SERVICE]);
        }
      });

      it('xsd-recursive (types and messages only) converts to a collection without requests', async function () {
        const { status, result } = await convertCorpus('xsd-recursive.wsdl', { requestType });
        expect(status.result).to.equal(true);
        expect(result.result).to.equal(true);
        expect(getRequests(getCollection(result))).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([NO_BINDINGS]);
        }
      });

      it('a WSDL with a portType and no binding converts to a collection without requests', async function () {
        const { status, result } = await convertWsdl(readRepro('i35-noBinding.wsdl'), { requestType });
        expect(status.result).to.equal(true);
        expect(getRequests(getCollection(result))).to.deep.equal([]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([NO_BINDINGS]);
        }
      });

      it('a folder of two abstract WSDLs that import nothing keeps a clear error', async function () {
        const { status, result } = await convertFolder(readFolder(path.join(REPROS_DIR, 'i35-twoAbstract'),
          'root.wsdl'), { requestType });
        expect(result).to.equal(undefined);
        expect(status.result).to.equal(false);
        expect(status.reason).to.equal(MISSING_ROOT_FILE);
        expect(status.reason).to.include('defines a wsdl:service');
        expect(MISSING_ROOT_FILE).to.equal('Provided multi-file WSDL definition doesn\'t contain any root file. ' +
          'The root file is the WSDL that defines a wsdl:service; when no file defines one, provide only the WSDL ' +
          'whose bindings should become requests.');
      });

      it('a folder of several WSDLs with a service that import nothing names that case', async function () {
        const { status } = await convertFolder([{ fileName: '/a.wsdl', content: readRepro('i30-twoPorts.wsdl') },
          { fileName: '/b.wsdl', content: readRepro('i30-twoPorts.wsdl').replace(/urn:echo/g, 'urn:x') }],
        { requestType });
        expect(status.reason).to.equal(MISSING_ROOT_FILE_SEVERAL_SERVICES);
        expect(MISSING_ROOT_FILE_SEVERAL_SERVICES).to.equal('Provided multi-file WSDL definition doesn\'t contain ' +
          'any root file. Several WSDLs define a wsdl:service and none of them imports the others; provide the root ' +
          'WSDL, which imports the others, with the files it imports.');
      });

      it('a folder whose WSDLs define no service takes the one no other imports as the root', async function () {
        const { status, result } = await convertFolder(readFolder(path.join(REPROS_DIR, 'i35-abstractImport'),
            'root.wsdl'), { requestType }),
          collection = getCollection(result),
          [request] = getRequests(collection);
        expect(status.result).to.equal(true);
        expect(getUrl(request)).to.equal('{{EchoBindingBaseUrl}}');
        expect(getRequestBody(request)).to.include('<tns1:EchoRequest xmlns:tns1="urn:defs">');
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([NO_SERVICE]);
        }
      });

      it('the multi-file root rules are unchanged when a WSDL defines a service', async function () {
        const { status, result } = await convertCorpus('imports', { requestType }),
          twoRoots = await convertFolder([{ fileName: '/a.wsdl', content: readRepro('i30-twoPorts.wsdl')
            .replace('<definitions ', '<definitions xmlns:x="urn:x" ')
            .replace('<types>', '<import namespace="urn:x" location="b.wsdl"/>\n  <types>') },
          { fileName: '/b.wsdl', content: readRepro('i30-twoPorts.wsdl').replace(/urn:echo/g, 'urn:x')
            .replace('<types>', '<import namespace="urn:echo" location="a.wsdl"/>\n  <types>') }], { requestType });
        expect(status.result).to.equal(true);
        expect(getRequests(getCollection(result)).length).to.be.above(0);
        expect(twoRoots.status.reason).to.equal(MULTIPLE_ROOT_FILES);
        if (requestType === 'SOAP') {
          expect(result.warnings.map((warning) => { return warning.code; })).to.not.include('NO_SERVICE');
        }
      });
    });
  });
});
