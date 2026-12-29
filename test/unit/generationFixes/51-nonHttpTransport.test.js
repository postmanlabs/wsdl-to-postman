const expect = require('chai').expect,
  { isNonHTTPAddress } = require('../../../lib/utils/urlUtils'),
  { isHTTPTransport, getBindingTransport } = require('../../../lib/utils/bindingAttachments'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getLayout
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  transportSkipped = (binding, transport) => {
    return {
      code: 'NON_HTTP_TRANSPORT_SKIPPED',
      message: `Binding ${binding} uses the SOAP transport ${transport}, which is not HTTP. Its operations were not ` +
        'added.',
      binding,
      transport
    };
  },
  addressSkipped = (service, port, address) => {
    return {
      code: 'NON_HTTP_ADDRESS_SKIPPED',
      message: `Port ${port} has the address ${address}, which is not an HTTP URL. Its operations were not added.`,
      service,
      port,
      address
    };
  };

/**
 * Converts a WSDL and returns its collection layout
 * @param {string} content the WSDL text
 * @param {object} options conversion options
 * @returns {Promise<object>} { result, collection, layout }
 */
async function convert(content, options) {
  const { result } = await convertWsdl(content, options),
    collection = getCollection(result);
  return { result, collection, layout: getLayout(collection) };
}

/**
 * Checks that a conversion reports the given warnings in SOAP mode only, and never in a description
 * @param {object} conversion { result, collection } of convert
 * @param {string} requestType SOAP or HTTP
 * @param {Array} warnings the expected SOAP-mode warnings
 * @returns {undefined} nothing
 */
function expectWarnings(conversion, requestType, warnings) {
  if (requestType === 'SOAP') {
    expect(conversion.result.warnings).to.deep.equal(warnings);
    expect(conversion.collection.description).to.equal(undefined);
  }
  else {
    expect(conversion.result.warnings).to.equal(undefined);
    expect(conversion.collection.info.description.content).to.equal('');
  }
  expect(JSON.stringify(conversion.collection)).to.not.include('which is not HTTP');
}

describe('Issue 51: endpoints that are not SOAP over HTTP are skipped', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('skips WSDL 1.1 SOAP bindings with a non-HTTP transport', async function () {
        const conversion = await convert(readRepro('i51.wsdl'), { requestType });
        expect(conversion.layout).to.deep.equal({
          variables: [{ key: 'HttpPortBaseUrl', value: 'http://h.example.com' }],
          items: [['Ping', '{{HttpPortBaseUrl}}/ping']]
        });
        expectWarnings(conversion, requestType, [
          transportSkipped('JmsB', 'http://www.w3.org/2010/soapjms/'),
          transportSkipped('TcpB', 'http://schemas.microsoft.com/soap/tcp'),
          transportSkipped('SmtpB', 'http://schemas.xmlsoap.org/soap/smtp')
        ]);
      });

      it('skips a WSDL 2.0 binding with wsoap:protocol JMS and an endpoint with a net.pipe: address',
        async function () {
          const conversion = await convert(readRepro('i51-wsdl20.wsdl'), { requestType });
          expect(conversion.layout).to.deep.equal({
            variables: [{ key: 'HttpEndpointBaseUrl', value: 'https://h.example.com' }],
            items: [['Ping', '{{HttpEndpointBaseUrl}}/ping']]
          });
          expectWarnings(conversion, requestType, [
            addressSkipped('S', 'PipeEndpoint', 'net.pipe://localhost/ping'),
            transportSkipped('JmsB', 'http://www.w3.org/2010/soapjms/')
          ]);
        });

      it('keeps every HTTP transport spelling, a missing transport and addresses without a scheme',
        async function () {
          const conversion = await convert(readRepro('i51-httpSpellings.wsdl'), { requestType });
          expect(conversion.layout.items).to.deep.equal([
            { folder: 'PlainPort', requests: [['Ping', '{{PlainPortBaseUrl}}/plain']] },
            { folder: 'UpperPort', requests: [['Ping', '{{UpperPortBaseUrl}}/upper']] },
            { folder: 'SecurePort', requests: [['Ping', '{{SecurePortBaseUrl}}/secure']] },
            { folder: 'Soap12Port', requests: [['Ping', '{{Soap12PortBaseUrl}}/soap12']] },
            { folder: 'NoTransportPort', requests: [['Ping', '{{NoTransportPortBaseUrl}}']] },
            { folder: 'RelativePort', requests: [['Ping', '{{RelativePortBaseUrl}}/services/ping']] }
          ]);
          expect(conversion.layout.variables.find((variable) => { return variable.key === 'NoTransportPortBaseUrl'; })
            .value).to.equal('REPLACE_WITH_ACTUAL_URL');
          expectWarnings(conversion, requestType, []);
        });

      it('keeps the SOAP 1.1 protocol of WSDL 2.0 (headers-addressing.wsdl)', async function () {
        const { result } = await convertCorpus('wsdl20/headers-addressing.wsdl', { requestType });
        expect(getRequests(getCollection(result))).to.not.have.length(0);
        if (requestType === 'SOAP') {
          expect(result.warnings.map((warning) => { return warning.code; })).to.not.include.members([
            'NON_HTTP_TRANSPORT_SKIPPED', 'NON_HTTP_ADDRESS_SKIPPED']);
        }
      });

      it('skips ports with a non-HTTP address on an HTTP binding', async function () {
        const conversion = await convert(readRepro('i51-addresses.wsdl'), { requestType });
        // QueueOnly's only port is skipped and TcpUnused has none: neither gets a placeholder (issue 34).
        expect(conversion.layout).to.deep.equal({
          variables: [{ key: 'HttpPortBaseUrl', value: 'http://h.example.com' }],
          items: [['Ping', '{{HttpPortBaseUrl}}/ping']]
        });
        expectWarnings(conversion, requestType, [
          addressSkipped('S', 'JmsPort', 'jms:queue:PING.Q?jndiConnectionFactoryName=CF&priority=1'),
          addressSkipped('S', 'TcpPort', 'net.tcp://h.example.com/ping'),
          addressSkipped('S', 'MailPort', 'mailto:ping@example.com'),
          addressSkipped('S', 'UrnPort', 'urn:example:ping'),
          addressSkipped('S', 'QueuePort', 'jms:queue:ONLY.Q'),
          transportSkipped('TcpUnused', 'http://schemas.microsoft.com/soap/tcp')
        ]);
      });

      it('a definition whose every endpoint is skipped gives an empty collection', async function () {
        const content = readRepro('i51.wsdl').replace(/<wsdl:port name="HttpPort"[\s\S]*?<\/wsdl:port>/, '')
            .replace(/<wsdl:binding name="HttpB"[\s\S]*?<\/wsdl:binding>/, ''),
          conversion = await convert(content, { requestType });
        expect(conversion.layout).to.deep.equal({ variables: [], items: [] });
        if (requestType === 'SOAP') {
          expect(conversion.result.warnings.map((warning) => { return warning.binding; }))
            .to.deep.equal(['JmsB', 'TcpB', 'SmtpB']);
        }
      });

      it('mtom_xop.wsdl: the jms: port is skipped', async function () {
        const conversion = { result: (await convertCorpus('mtom_xop.wsdl', { requestType })).result };
        conversion.collection = getCollection(conversion.result);
        conversion.layout = getLayout(conversion.collection);
        expect(conversion.layout.items.map((item) => { return item.folder; }))
          .to.deep.equal(['TestMtomPort', 'TestMtomProviderPort']);
        conversion.layout.variables.forEach((variable) => { expect(variable.value).to.not.match(/^jms:/); });
        expectWarnings(conversion, requestType,
          [addressSkipped('TestMtomJMSService', 'TestMtomJMSPort', 'jms:queue:person.queue')]);
      });

      it('WCF net.tcp endpoints removed', async function () {
        const { result } = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' }),
          layout = getLayout(getCollection(result));
        layout.variables.forEach((variable) => { expect(variable.value).to.not.match(/^net\.tcp:\/\//); });
        expect(layout.items.map((item) => { return item.folder; })).to.not.include.members(['nettcpdefaultBinding',
          'nettcpdefaultBinding1']);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([
            transportSkipped('nettcpdefaultBinding', 'http://schemas.microsoft.com/soap/tcp'),
            transportSkipped('nettcpdefaultBinding1', 'http://schemas.microsoft.com/soap/tcp')
          ]);
        }
      });
    });
  });

  it('isNonHTTPAddress unit cases', function () {
    expect(['http://a', 'HTTPS://a', 'localhost:8080/x', 'REPLACE_WITH_ACTUAL_URL', '/rel', 'jms:queue:q',
      'net.tcp://h/x', 'mailto:a@b', 'urn:x', undefined, ''].map(isNonHTTPAddress))
      .to.deep.equal([false, false, false, false, false, true, true, true, true, false, false]);
  });

  it('isHTTPTransport unit cases', function () {
    expect([undefined, '', 'http://schemas.xmlsoap.org/soap/http/', 'HTTP://schemas.xmlsoap.org/soap/http',
      'http://www.w3.org/2003/05/soap/bindings/HTTP/', 'http://www.w3.org/2006/01/soap11/bindings/HTTP/',
      'http://schemas.xmlsoap.org/soap/https', 'http://www.w3.org/2010/soapjms/',
      'http://schemas.microsoft.com/soap/tcp'].map(isHTTPTransport))
      .to.deep.equal([true, true, true, true, true, true, true, false, false]);
  });

  it('getBindingTransport reads soap:binding transport, else wsoap:protocol', function () {
    expect(getBindingTransport({ 'soap12:binding': { '@_transport': 'urn:t' } })).to.equal('urn:t');
    expect(getBindingTransport({ '@_wsoap:protocol': 'urn:p' })).to.equal('urn:p');
    expect(getBindingTransport({ 'http:binding': { '@_verb': 'GET' } })).to.equal(undefined);
  });
});
