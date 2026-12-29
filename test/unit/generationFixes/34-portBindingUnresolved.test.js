const expect = require('chai').expect,
  { SchemaPack } = require('../../../lib/SchemaPack'),
  { syncV3Collection } = require('../../../index'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  PORT_BINDING_NOT_FOUND = {
    code: 'PORT_BINDING_NOT_FOUND',
    message: 'Port "EchoPort" of service "EchoService" references binding "tns:EchoBindingX", which is not defined. ' +
      'Defined bindings: EchoBinding. No requests were created for this port.',
    service: 'EchoService',
    port: 'EchoPort',
    binding: 'tns:EchoBindingX'
  },
  BINDING_WITHOUT_PORT = {
    code: 'BINDING_WITHOUT_PORT',
    message: 'Binding "EchoBinding" is not referenced by any wsdl:port, so its endpoint address is unknown. Its ' +
      'requests use the {{EchoBindingBaseUrl}} variable, which must be filled in.',
    binding: 'EchoBinding'
  },
  // An HTTP GET binding that no port references, next to the SOAP one of i34-unusedBinding.wsdl.
  UNUSED_HTTP_BINDING = readRepro('i34-unusedBinding.wsdl')
    .replace('xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"',
      'xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:http="http://schemas.xmlsoap.org/wsdl/http/" ' +
      'xmlns:mime="http://schemas.xmlsoap.org/wsdl/mime/"')
    .replace(/<binding name="EchoBinding2"[\s\S]*?<\/binding>/,
      `<binding name="EchoHttpBinding" type="tns:EchoPortType">
    <http:binding verb="GET"/>
    <operation name="Echo"><http:operation location="/echo"/>
      <input><http:urlEncoded/></input><output><mime:mimeXml part="parameters"/></output></operation>
  </binding>`);

/**
 * Converts a WSDL and returns its requests and collection variables
 * @param {string} content the WSDL text
 * @param {string} requestType SOAP or HTTP
 * @returns {Promise<object>} { result, collection, requests, variables, urls }
 */
async function convert(content, requestType) {
  const { result } = await convertWsdl(content, { requestType }),
    collection = getCollection(result),
    requests = getRequests(collection);
  return {
    result,
    collection,
    requests,
    variables: (requestType === 'SOAP' ? collection.variables : collection.variable || []).map((variable) => {
      return { key: variable.key, value: variable.value };
    }),
    urls: requests.map((request) => {
      if (request.$kind) {
        return request.url;
      }
      return request.request.url ? request.request.url.raw ||
        (request.request.url.host || []).join('.') + (request.request.url.path || []).map((segment) => {
          return '/' + segment;
        }).join('') : undefined;
    })
  };
}

/**
 * Converts a WSDL in HTTP mode and validates the generated requests and examples against it
 * @param {string} content the WSDL text
 * @returns {Promise<Array>} the mismatch reasons of each request and response
 */
function validateGenerated(content) {
  return new Promise((resolve, reject) => {
    const schemaPack = new SchemaPack({ type: 'folder', data: [{ fileName: '/s.wsdl', content }] },
      { requestType: 'HTTP' });
    schemaPack.mergeAndValidate((mergeError) => {
      if (mergeError) {
        return reject(mergeError);
      }
      schemaPack.convert((convertError, conversion) => {
        if (convertError) {
          return reject(convertError);
        }
        schemaPack.validateTransaction(getRequests(getCollection(conversion)), (error, result) => {
          if (error) {
            return reject(error);
          }
          resolve([].concat(...Object.values(result.requests).map((request) => {
            return [].concat(...request.endpoints.map((endpoint) => {
              return [endpoint.mismatches.map((mismatch) => { return mismatch.reason; })]
                .concat(Object.values(endpoint.responses).map((response) => {
                  return response.mismatches.map((mismatch) => { return mismatch.reason; });
                }));
            }));
          })));
        });
      });
    });
  });
}

describe('Issue 34: a port whose binding is missing, and a binding without a port', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('a dangling port is reported and its binding gets the placeholder URL (r6)', async function () {
        const { result, collection, variables, urls } = await convert(readRepro('i34.wsdl'), requestType);
        expect(urls).to.deep.equal(['{{EchoBindingBaseUrl}}']);
        expect(variables).to.deep.equal([{ key: 'EchoBindingBaseUrl', value: '' }]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([PORT_BINDING_NOT_FOUND, BINDING_WITHOUT_PORT]);
          expect(collection.description).to.equal(undefined);
        }
        else {
          expect(result.warnings).to.equal(undefined);
          expect(collection.info.description.content).to.equal('');
        }
      });

      it('a binding no port references gets the placeholder URL next to the port one (r12)', async function () {
        const { result, requests, variables, urls } = await convert(readRepro('i34-unusedBinding.wsdl'),
          requestType);
        expect(requests).to.have.length(2);
        expect(urls).to.deep.equal(['{{EchoPortBaseUrl}}/echo', '{{EchoBinding2BaseUrl}}']);
        expect(variables).to.deep.equal([{ key: 'EchoPortBaseUrl', value: 'http://localhost:8080' },
          { key: 'EchoBinding2BaseUrl', value: '' }]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'BINDING_WITHOUT_PORT', message: 'Binding "EchoBinding2" ' +
            'is not referenced by any wsdl:port, so its endpoint address is unknown. Its requests use the ' +
            '{{EchoBinding2BaseUrl}} variable, which must be filled in.', binding: 'EchoBinding2' }]);
        }
      });

      it('an HTTP binding no port references keeps requests without a URL, and is reported', async function () {
        const { result, requests, variables, urls } = await convert(UNUSED_HTTP_BINDING, requestType);
        expect(requests).to.have.length(2);
        expect(urls[0]).to.equal('{{EchoPortBaseUrl}}/echo');
        expect(urls[1] || '').to.not.include('BaseUrl');
        expect(variables).to.deep.equal([{ key: 'EchoPortBaseUrl', value: 'http://localhost:8080' }]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'BINDING_WITHOUT_PORT', message: 'Binding ' +
            '"EchoHttpBinding" is not referenced by any wsdl:port, so its endpoint address is unknown. Its requests ' +
            'have no URL.', binding: 'EchoHttpBinding' }]);
        }
      });

      it('a binding without a port named like a port variable gets a variable of its own', async function () {
        const { result, variables, urls } = await convert(readRepro('i34-keyCollision.wsdl'), requestType);
        expect(urls).to.deep.equal(['{{EchoBinding2BaseUrl}}/echo', '{{EchoBinding2BaseUrl2}}']);
        expect(variables).to.deep.equal([{ key: 'EchoBinding2BaseUrl', value: 'http://localhost:8080' },
          { key: 'EchoBinding2BaseUrl2', value: '' }]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'BINDING_WITHOUT_PORT', message: 'Binding "EchoBinding2" ' +
            'is not referenced by any wsdl:port, so its endpoint address is unknown. Its requests use the ' +
            '{{EchoBinding2BaseUrl2}} variable, which must be filled in.', binding: 'EchoBinding2' }]);
        }
      });

      it('a port without a binding attribute is reported as such', async function () {
        const { result, urls } = await convert(readRepro('i34-noBindingAttribute.wsdl'), requestType);
        expect(urls).to.deep.equal(['{{P1BaseUrl}}/echo']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{ code: 'PORT_BINDING_NOT_FOUND', message: 'Port "P0" of service ' +
            '"EchoService" has no binding attribute. No requests were created for this port.',
          service: 'EchoService', port: 'P0' }]);
        }
      });

      it('a WSDL 2.0 binding that no endpoint references gets the placeholder URL and is reported',
        async function () {
          const content = readRepro('i33-wsdl20Header.wsdl').replace('<wsoap:header element="tns:authToken" ' +
              'mustUnderstand="true"/>', '').replace('binding="tns:b"', 'binding="tns:other"'),
            { result, variables, urls } = await convert(content, requestType);
          expect(urls).to.deep.equal(['{{bBaseUrl}}']);
          expect(variables).to.deep.equal([{ key: 'bBaseUrl', value: '' }]);
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([{ code: 'BINDING_WITHOUT_PORT', message: 'Binding "b" is not ' +
              'referenced by any wsdl:endpoint, so its endpoint address is unknown. Its requests use the ' +
              '{{bBaseUrl}} variable, which must be filled in.', binding: 'b' }]);
          }
        });

      it('headers-and-bindings reports its BrokenPort once, and no binding goes without a port', async function () {
        const { result } = await convertCorpus('headers-and-bindings.wsdl', { requestType }),
          collection = getCollection(result);
        expect(JSON.stringify(collection)).to.not.include('BindingBaseUrl');
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => {
            return warning.code === 'PORT_BINDING_NOT_FOUND' || warning.code === 'BINDING_WITHOUT_PORT';
          })).to.deep.equal([{ code: 'PORT_BINDING_NOT_FOUND', message: 'Port "BrokenPort" of service "SvcService" ' +
            'references binding "tns:MissingBinding", which is not defined. Defined bindings: DocBinding, ' +
            'Soap12Binding, PolicyRefBinding, HttpBinding. No requests were created for this port.',
          service: 'SvcService', port: 'BrokenPort', binding: 'tns:MissingBinding' }]);
        }
      });

      it('a port referencing an imported binding of another namespace is not reported', async function () {
        const { result } = await convertCorpus('imports', { requestType });
        if (requestType === 'SOAP') {
          expect(result.warnings.filter((warning) => { return warning.code === 'PORT_BINDING_NOT_FOUND'; }))
            .to.deep.equal([]);
        }
      });
    });
  });

  it('syncV3Collection keeps the address a user filled into a placeholder variable', async function () {
    const latest = { collection: getCollection((await convertWsdl(readRepro('i34.wsdl'))).result) },
      existing = JSON.parse(JSON.stringify(latest));
    existing.collection.variables = [{ key: 'EchoBindingBaseUrl', value: 'https://echo.example.com' }];
    expect(syncV3Collection(latest, existing).collection.variables).to.deep.equal([
      { key: 'EchoBindingBaseUrl', value: 'https://echo.example.com' }]);
    existing.collection.variables = [];
    expect(syncV3Collection(latest, existing).collection.variables).to.deep.equal([
      { key: 'EchoBindingBaseUrl', value: '' }]);
  });

  it('validates a request with the placeholder URL with no mismatch', async function () {
    (await validateGenerated(readRepro('i34.wsdl'))).forEach((reasons) => {
      expect(reasons).to.deep.equal([]);
    });
  });
});
