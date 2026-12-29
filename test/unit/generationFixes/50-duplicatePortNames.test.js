const expect = require('chai').expect,
  { syncV3Collection } = require('../../../index'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getLayout
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'];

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
 * Returns every request URL of a layout
 * @param {Array} items the layout items
 * @returns {Array} the URLs
 */
function getUrls(items) {
  return [].concat(...items.map((item) => { return Array.isArray(item) ? [item[1]] : getUrls(item.requests); }));
}

describe('Issue 50: ports with the same name in different services', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('WSDL 2.0 endpoints with the same name in two services get separate folders and variables',
        async function () {
          const { result, layout } = await convert(readRepro('i50.wsdl'), { requestType });
          expect(layout).to.deep.equal({
            variables: [
              { key: 'EU.SOAPEndpointBaseUrl', value: 'https://eu.example.com' },
              { key: 'US.SOAPEndpointBaseUrl', value: 'https://us.example.com' }
            ],
            items: [
              { folder: 'EU.SOAPEndpoint', requests: [['Ping', '{{EU.SOAPEndpointBaseUrl}}/ping']] },
              { folder: 'US.SOAPEndpoint', requests: [['Ping', '{{US.SOAPEndpointBaseUrl}}/ping']] }
            ]
          });
          getUrls(layout.items).forEach((url) => { expect(url.startsWith('{{')).to.equal(true); });
          if (requestType === 'SOAP') {
            expect(result.warnings).to.deep.equal([]);
          }
        });

      it('WSDL 1.1 duplicate port names across services', async function () {
        const { layout } = await convert(readRepro('i50-wsdl11.wsdl'), { requestType });
        expect(layout).to.deep.equal({
          variables: [
            { key: 'EU.MainBaseUrl', value: 'https://eu.example.com' },
            { key: 'US.MainBaseUrl', value: 'https://us.example.com' }
          ],
          items: [
            { folder: 'EU.Main', requests: [['Ping', '{{EU.MainBaseUrl}}/ping']] },
            { folder: 'US.Main', requests: [['Ping', '{{US.MainBaseUrl}}/ping']] }
          ]
        });
      });

      it('only names used by ports of several services are qualified; a skipped port does not count',
        async function () {
          const { layout } = await convert(readRepro('i50-mixed.wsdl'), { requestType });
          // US's Queue port has a jms: address (issue 51), so EU's Queue is the only one written.
          expect(layout.items.map((item) => { return item.folder; }))
            .to.deep.equal(['EU.Main', 'Queue', 'US.Main', 'Backup']);
          expect(layout.variables.map((variable) => { return variable.key; }))
            .to.deep.equal(['EU.MainBaseUrl', 'QueueBaseUrl', 'US.MainBaseUrl', 'BackupBaseUrl']);
        });

      it('unique port names are not renamed', async function () {
        const envelopeStyles = getLayout(getCollection((await convertCorpus('envelope-styles.wsdl',
            { requestType })).result)),
          wcf = getLayout(getCollection((await convertCorpus('wcf', { requestType,
            rootFileName: 'tempuri.org.wsdl' })).result));
        expect(envelopeStyles.items.map((item) => { return item.folder; })).to.deep.equal(['Soap11Plain',
          'Soap11Addressed', 'Soap11Addressed2004', 'Soap12Plain', 'Soap12Addressed']);
        expect(wcf.items.map((item) => { return item.folder; })).to.deep.equal(['defaultEndpoint', 'defaultBasic',
          'basicHttpEndpoint', 'basicHttpsEndpoint', 'httpsoap11Endpoint', 'httpsoap12Endpoint', 'httpbinaryEndpoint',
          'httpssoap11Endpoint', 'httpssoap12Endpoint']);
        [envelopeStyles, wcf].forEach((layout) => {
          layout.items.forEach((item) => {
            expect(layout.variables.map((variable) => { return variable.key; })).to.include(`${item.folder}BaseUrl`);
          });
        });
      });

      it('hello_world qualifies only its SoapPort ports and gives no request a literal URL', async function () {
        const layout = getLayout(getCollection((await convertCorpus('hello_world.wsdl', { requestType })).result));
        expect(layout.variables).to.deep.equal([
          { key: 'SOAPService.SoapPortBaseUrl', value: 'http://localhost:9000' },
          { key: 'SoapPort1BaseUrl', value: 'http://localhost:7000' },
          { key: 'SoapProviderPortBaseUrl', value: 'http://localhost:9003' },
          { key: 'SoapDispatchPortBaseUrl', value: 'http://localhost:9006' },
          { key: 'SoapPort_Test1BaseUrl', value: 'http://localhost:9100' },
          { key: 'SoapPort_Test2BaseUrl', value: 'http://localhost:9101' },
          { key: 'SOAPServiceAddressing.SoapPortBaseUrl', value: 'http://localhost:9008' },
          { key: 'SOAPServiceConcurrencyTest.SoapPortBaseUrl', value: 'http://localhost:9009' },
          { key: 'SOAPServiceBogusAddressTest.SoapPortBaseUrl', value: 'FOO' },
          { key: 'GreeterPortBaseUrl', value: 'http://localhost:9020' },
          { key: 'SoapPort2BaseUrl', value: 'http://localhost:7600' },
          { key: 'DocLitBarePortBaseUrl', value: 'http://localhost:9021' }
        ]);
        layout.items.forEach((folder) => {
          folder.requests.forEach(([name, url]) => {
            expect(url.startsWith(`{{${folder.folder}BaseUrl}}`), `${folder.folder} ${name}`).to.equal(true);
          });
        });
      });

      it('a qualified name that is another port\'s literal name gets a numbered suffix', async function () {
        const content = readRepro('i50-wsdl11.wsdl').replace('</wsdl:definitions>', '  <wsdl:service name="Z">' +
            '<wsdl:port name="EU.Main" binding="tns:B1"><soap:address location="https://z.example.com/ping"/>' +
            '</wsdl:port></wsdl:service>\n</wsdl:definitions>'),
          { layout } = await convert(content, { requestType });
        expect(layout.items).to.deep.equal([
          { folder: 'EU.Main', requests: [['Ping', '{{EU.MainBaseUrl}}/ping']] },
          { folder: 'EU.Main2', requests: [['Ping', '{{EU.Main2BaseUrl}}/ping']] },
          { folder: 'US.Main', requests: [['Ping', '{{US.MainBaseUrl}}/ping']] }
        ]);
      });

      it('folder strategy Service uses the qualified variables', async function () {
        const { layout } = await convert(readRepro('i50.wsdl'), { requestType, folderStrategy: 'Service' });
        expect(layout.items).to.deep.equal([
          { folder: 'EU', requests: [['Ping', '{{EU.SOAPEndpointBaseUrl}}/ping']] },
          { folder: 'US', requests: [['Ping', '{{US.SOAPEndpointBaseUrl}}/ping']] }
        ]);
      });
    });
  });

  it('syncV3Collection pairs only port folders by their <port> suffix', function () {
    const request = (url) => { return { $kind: 'soap-request', name: 'Ping', url, action: 'urn:t#Ping' }; },
      // A Service folder strategy folder of a service named Bar.Foo, next to an older folder Foo.
      latest = { collection: { $kind: 'collection', name: 'C', items: [
        { $kind: 'collection', name: 'Bar.Foo', items: [request('{{FooBaseUrl}}/ping')] }] } },
      existing = { collection: { $kind: 'collection', name: 'C', items: [
        { $kind: 'collection', id: 'foo', name: 'Foo', items: [request('{{FooBaseUrl}}/ping')] }] } },
      merged = syncV3Collection(latest, existing).collection;
    expect(merged.items.map((item) => { return [item.name, item.id]; }))
      .to.deep.equal([['Bar.Foo', undefined], ['Foo', 'foo']]);
  });

  it('syncV3Collection pairs a <service>.<port> folder with the <port> folder it had before', async function () {
    const latest = { collection: (await convert(readRepro('i50-wsdl11.wsdl'))).collection },
      existing = JSON.parse(JSON.stringify(latest)),
      folder = existing.collection.items[0];
    // Before the second service's port was generated, the first one's folder had the port name.
    folder.name = 'Main';
    folder.id = 'user-folder';
    existing.collection.items = [folder];
    let merged;
    folder.items[0].body.content = folder.items[0].body.content.replace('>string<', '>mine<');
    merged = syncV3Collection(latest, existing).collection;
    expect(merged.items.map((item) => { return [item.name, item.id]; }))
      .to.deep.equal([['EU.Main', 'user-folder'], ['US.Main', undefined]]);
    expect(merged.items[0].items[0].body.content).to.include('>mine<');
    expect(merged.items[1].items[0].body.content).to.include('>string<');
  });
});
