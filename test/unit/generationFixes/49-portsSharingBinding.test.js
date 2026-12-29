const expect = require('chai').expect,
  { syncV3Collection } = require('../../../index'),
  { TransactionValidator } = require('../../../lib/TransactionValidator'),
  {
    convertWsdl,
    convertCorpus,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    getLayout,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  PROD_TEST = {
    variables: [
      { key: 'ProdBaseUrl', value: 'https://api.example.com' },
      { key: 'TestBaseUrl', value: 'https://test.example.com' }
    ],
    items: [
      { folder: 'Prod', requests: [['Ping', '{{ProdBaseUrl}}/ws/ping']] },
      { folder: 'Test', requests: [['Ping', '{{TestBaseUrl}}/ws/ping']] }
    ]
  },
  WCF_OPERATIONS = ['EchoWithTimeout', 'MessageRequestReply', 'Echo', 'EchoComplex', 'TestFault',
    'ThrowInvalidOperationException', 'GetDataUsingDataContract', 'ValidateMessagePropertyHeaders', 'UserGetAuthToken',
    'UserGamePlayGetList', 'MessageContractRequestReply', 'MessageContractRequestReplyNotWrapped',
    'EchoHttpRequestMessageProperty'];

/**
 * Converts a WSDL and returns its collection
 * @param {string} content the WSDL text
 * @param {object} options conversion options
 * @returns {Promise<object>} { result, collection, requests, layout }
 */
async function convert(content, options) {
  const { result } = await convertWsdl(content, options),
    collection = getCollection(result);
  return { result, collection, requests: getRequests(collection), layout: getLayout(collection) };
}

/**
 * Returns what a request copy holds apart from its URL: body, action or SOAPAction, settings and examples
 * @param {object} request a v3 or v2.1 request
 * @returns {object} the fields that must be the same in every port copy
 */
function getPortIndependentFields(request) {
  return {
    body: getRequestBody(request),
    action: request.$kind ? request.action : request.request.header,
    settings: request.settings,
    examples: getExamples(request).map((example) => { return [example.name, example.statusCode, example.body]; })
  };
}

/**
 * Lists every object reachable from a value
 * @param {*} value the value
 * @param {Set} objects the objects found so far
 * @returns {Set} the objects
 */
function collectObjects(value, objects = new Set()) {
  if (value && typeof value === 'object' && !objects.has(value)) {
    objects.add(value);
    Object.values(value).forEach((child) => { collectObjects(child, objects); });
  }
  return objects;
}

describe('Issue 49: every port or endpoint of a binding gets its own folder, variable and requests', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('emits one folder per port that shares a binding (WSDL 1.1)', async function () {
        const { result, collection, layout, requests } = await convert(readRepro('i49.wsdl'), { requestType });
        expect(layout).to.deep.equal(PROD_TEST);
        expect(getPortIndependentFields(requests[1])).to.deep.equal(getPortIndependentFields(requests[0]));
        expect(getRequestBody(requests[0])).to.include('<tns:v>string</tns:v>');
        if (requestType === 'SOAP') {
          expect(requests[1].settings).to.deep.equal({ soapVersion: '1.1' });
          expect(requests[1].action).to.equal('urn:t#Ping');
          expect(requests[1].examples[0].request.url).to.equal('{{TestBaseUrl}}/ws/ping');
          expect(result.warnings).to.deep.equal([]);
          expect(collection.description).to.equal(undefined);
        }
      });

      it('ports on the same binding in different services', async function () {
        const { layout } = await convert(readRepro('i49-twoServices.wsdl'), { requestType });
        expect(layout).to.deep.equal(PROD_TEST);
      });

      it('three services, one of them without ports, keep document order and their own descriptions',
        async function () {
          const { collection, layout } = await convert(readRepro('i49-threeServices.wsdl'), { requestType });
          expect(layout.items).to.deep.equal([
            { folder: 'PortA', requests: [['Ping', '{{PortABaseUrl}}/ping']] },
            { folder: 'PortB', requests: [['Ping', '{{PortBBaseUrl}}/ping']] },
            { folder: 'PortC', requests: [['Ping', '{{PortCBaseUrl}}/ping']] }
          ]);
          expect(layout.variables.map((variable) => { return variable.key; }))
            .to.deep.equal(['PortABaseUrl', 'PortBBaseUrl', 'PortCBaseUrl']);
          if (requestType === 'SOAP') {
            expect(collection.items.map((folder) => { return folder.description; }))
              .to.deep.equal(['Service A', 'Service B', undefined]);
          }
        });

      it('WSDL 2.0 endpoints sharing a binding', async function () {
        const { layout, requests } = await convert(readRepro('i49-wsdl20.wsdl'), { requestType });
        expect(layout).to.deep.equal(PROD_TEST);
        requests.forEach((request) => {
          if (requestType === 'SOAP') {
            expect(request.settings.soapVersion).to.equal('1.2');
          }
          else {
            expect(request.request.header.find((header) => { return header.key === 'Content-Type'; }).value)
              .to.equal('application/soap+xml; charset=utf-8; action="urn:t#Ping"');
          }
        });
      });

      it('every endpoint of a shared binding generates requests, across services (49b)', async function () {
        const { layout } = await convert(readRepro('i49b.wsdl'), { requestType });
        expect(layout).to.deep.equal({
          variables: [
            { key: 'primaryEpBaseUrl', value: 'https://primary.example.test' },
            { key: 'mirrorEpBaseUrl', value: 'https://mirror.example.test' }
          ],
          items: [
            { folder: 'primaryEp', requests: [['greet', '{{primaryEpBaseUrl}}/greet']] },
            { folder: 'mirrorEp', requests: [['greet', '{{mirrorEpBaseUrl}}/greet']] }
          ]
        });
      });

      it('a reusable WSDL 2.0 binding takes the interface of each service that applies it', async function () {
        const { layout, requests } = await convert(readRepro('i49-reusableTwoInterfaces.wsdl'), { requestType });
        expect(layout.items).to.deep.equal([
          { folder: 'greeterEp', requests: [['greet', '{{greeterEpBaseUrl}}/soap']] },
          { folder: 'monitorEp', requests: [['status', '{{monitorEpBaseUrl}}/soap']] },
          { folder: 'mirrorEp', requests: [['greet', '{{mirrorEpBaseUrl}}/soap']] }
        ]);
        expect(getRequestBody(requests[1])).to.include('<tns:status xmlns:tns="urn:acme">100</tns:status>');
        expect(getRequestBody(requests[2])).to.equal(getRequestBody(requests[0]));
      });

      it('two ports with the same binding and the same address produce one copy', async function () {
        const { layout } = await convert(readRepro('i49-sameAddress.wsdl'), { requestType }),
          mixedCase = await convert(readRepro('i49.wsdl').replace('https://test.example.com/ws/ping',
            'HTTPS://API.example.com/ws/ping'), { requestType });
        expect(layout).to.deep.equal(PROD_TEST);
        // Scheme and host are case-insensitive (RFC 3986 section 6.2.2.1).
        expect(mixedCase.layout.items).to.deep.equal([['Ping', '{{ProdBaseUrl}}/ws/ping']]);
      });

      it('ports without an address are each kept', async function () {
        const wsdl11 = await convert(readRepro('i49.wsdl').replace(/<soap:address[^>]*\/>/g, ''), { requestType }),
          wsdl20 = await convert(readRepro('i49-wsdl20.wsdl').replace(/ address="[^"]*"/g, ''), { requestType });
        [wsdl11, wsdl20].forEach(({ layout }) => {
          expect(layout.items.map((item) => { return item.folder; })).to.deep.equal(['Prod', 'Test']);
        });
      });

      it('a reusable binding at one address keeps each interface, and one copy per interface', async function () {
        const { result, layout } = await convert(readRepro('i49-reusableSameAddress.wsdl'), { requestType });
        expect(layout.items).to.deep.equal([
          { folder: 'greeterEp', requests: [['greet', '{{greeterEpBaseUrl}}/soap']] },
          { folder: 'monitorEp', requests: [['status', '{{monitorEpBaseUrl}}/soap']] }
        ]);
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([]);
        }
      });

      it('WCF fixture keeps basicHttpEndpoint', async function () {
        const { result } = await convertCorpus('wcf', { requestType, rootFileName: 'tempuri.org.wsdl' }),
          collection = getCollection(result),
          folders = collection.items || collection.item,
          index = folders.findIndex((folder) => { return folder.name === 'basicHttpEndpoint'; }),
          requests = getRequests(folders[index]);
        expect(folders[index - 1].name).to.equal('defaultBasic');
        expect(requests.map((request) => { return request.name; })).to.deep.equal(WCF_OPERATIONS);
        requests.forEach((request) => {
          expect(getLayout({ items: [request] }).items[0][1])
            .to.match(/^\{\{basicHttpEndpointBaseUrl\}\}\/WcfProjectNService\/WcfProjectNService\.svc\/basicHttp/);
        });
      });

      it('an unbound binding keeps its placeholder requests, reported once', async function () {
        const { result, layout } = await convert(readRepro('i49-unusedBinding.wsdl'), { requestType });
        expect(layout).to.deep.equal({
          variables: [{ key: 'PBaseUrl', value: 'https://p.example.com' }, { key: 'UnusedBaseUrl', value: '' }],
          items: [
            { folder: 'Unnamed Port', requests: [['OpA', '{{UnusedBaseUrl}}'], ['OpB', '{{UnusedBaseUrl}}'],
              ['OpC', '{{UnusedBaseUrl}}']] },
            { folder: 'P', requests: [['OpA', '{{PBaseUrl}}/x']] }
          ]
        });
        if (requestType === 'SOAP') {
          expect(result.warnings).to.deep.equal([{
            code: 'BINDING_WITHOUT_PORT',
            message: 'Binding "Unused" is not referenced by any wsdl:port, so its endpoint address is unknown. Its ' +
              'requests use the {{UnusedBaseUrl}} variable, which must be filled in.',
            binding: 'Unused'
          }]);
        }
      });

      it('corpus fixtures that reuse a binding get every port', async function () {
        const folderSizes = async (file) => {
          const collection = getCollection((await convertCorpus(file, { requestType })).result);
          return (collection.items || collection.item).map((folder) => {
            return [folder.name, getRequests(folder).length];
          });
        };
        expect(await folderSizes('envelope-styles.wsdl')).to.deep.equal([['Soap11Plain', 5], ['Soap11Addressed', 5],
          ['Soap11Addressed2004', 5], ['Soap12Plain', 5], ['Soap12Addressed', 5]]);
        expect(await folderSizes('wsdl20/inheritance.wsdl')).to.deep.equal([['soapEndpoint', 5],
          ['mirrorEndpoint', 5], ['httpEndpoint', 5]]);
        expect(await folderSizes('mtom_xop.wsdl')).to.deep.equal([['TestMtomPort', 2], ['TestMtomProviderPort', 2]]);
        // SOAPServiceAddressingDocLitBare's port has the binding and address of SoapPort2, so it adds no copy.
        expect(await folderSizes('hello_world.wsdl')).to.deep.equal([['SOAPService.SoapPort', 7], ['SoapPort1', 7],
          ['SoapProviderPort', 7], ['SoapDispatchPort', 7], ['SoapPort_Test1', 7], ['SoapPort_Test2', 7],
          ['SOAPServiceAddressing.SoapPort', 7], ['SOAPServiceConcurrencyTest.SoapPort', 7],
          ['SOAPServiceBogusAddressTest.SoapPort', 7], ['GreeterPort', 7], ['SoapPort2', 1], ['DocLitBarePort', 1]]);
      });

      it('port copies share no object', async function () {
        const { requests } = await convert(readRepro('i49.wsdl'), { requestType }),
          prodObjects = collectObjects(requests[0]);
        expect([...collectObjects(requests[1])].filter((object) => { return prodObjects.has(object); }))
          .to.deep.equal([]);
      });

      it('folder strategy Service puts the copies of one service side by side', async function () {
        const single = await convert(readRepro('i49.wsdl'), { requestType, folderStrategy: 'Service' }),
          two = await convert(readRepro('i49-twoServices.wsdl'), { requestType, folderStrategy: 'Service' });
        // One service gives one group, which is not put in a folder.
        expect(single.layout).to.deep.equal({ variables: PROD_TEST.variables,
          items: [['Ping', '{{ProdBaseUrl}}/ws/ping'], ['Ping', '{{TestBaseUrl}}/ws/ping']] });
        expect(two.layout).to.deep.equal({ variables: PROD_TEST.variables, items: [
          { folder: 'ProdService', requests: [['Ping', '{{ProdBaseUrl}}/ws/ping']] },
          { folder: 'TestService', requests: [['Ping', '{{TestBaseUrl}}/ws/ping']] }
        ] });
      });

      it('folder strategy No folders lists every copy', async function () {
        const { layout } = await convert(readRepro('i49-threeServices.wsdl'),
          { requestType, folderStrategy: 'No folders' });
        expect(layout.items).to.deep.equal([['Ping', '{{PortABaseUrl}}/ping'], ['Ping', '{{PortBBaseUrl}}/ping'],
          ['Ping', '{{PortCBaseUrl}}/ping']]);
      });
    });
  });

  it('validateTransaction matches each copy to the operation of its own port, with no mismatch', async function () {
    const original = TransactionValidator.prototype.getOperationFromWSDLObjectByUrlPathNameProtocol,
      matched = [];
    TransactionValidator.prototype.getOperationFromWSDLObjectByUrlPathNameProtocol = function (info, wsdlObject) {
      const operation = original.call(this, info, wsdlObject);
      matched.push([info.fullURL, operation.portName, operation.name]);
      return operation;
    };
    try {
      for (const file of ['i49.wsdl', 'i49-reusableTwoInterfaces.wsdl', 'i49-unusedBinding.wsdl']) {
        const validation = await validateConversion([{ fileName: '/s.wsdl', content: readRepro(file) }]);
        expect(validation.missing, file).to.deep.equal([]);
        validation.endpoints.forEach((endpoint) => {
          expect(endpoint.mismatches, file).to.deep.equal([]);
          endpoint.responses.forEach((response) => { expect(response, file).to.deep.equal([]); });
        });
      }
    }
    finally {
      TransactionValidator.prototype.getOperationFromWSDLObjectByUrlPathNameProtocol = original;
    }
    expect(matched).to.deep.equal([
      ['{{ProdBaseUrl}}/ws/ping', 'Prod', 'Ping'],
      ['{{TestBaseUrl}}/ws/ping', 'Test', 'Ping'],
      ['{{greeterEpBaseUrl}}/soap', 'greeterEp', 'greet'],
      ['{{monitorEpBaseUrl}}/soap', 'monitorEp', 'status'],
      ['{{mirrorEpBaseUrl}}/soap', 'mirrorEp', 'greet'],
      ['{{UnusedBaseUrl}}', '', 'OpA'],
      ['{{UnusedBaseUrl}}', '', 'OpB'],
      ['{{UnusedBaseUrl}}', '', 'OpC'],
      ['{{PBaseUrl}}/x', 'P', 'OpA']
    ]);
  });

  describe('syncV3Collection', function () {
    const edit = (request) => {
      request.id = 'user-ping';
      request.body.content = request.body.content.replace('<tns:v>string</tns:v>', '<tns:v>mine</tns:v>');
    };

    it('keeps the edits in the folder of the port that existed and adds the new port', async function () {
      const latest = { collection: (await convert(readRepro('i49.wsdl'))).collection },
        existing = JSON.parse(JSON.stringify(latest));
      let merged;
      existing.collection.items = existing.collection.items.slice(0, 1);
      edit(existing.collection.items[0].items[0]);
      merged = syncV3Collection(latest, existing).collection;
      expect(getLayout(merged)).to.deep.equal(PROD_TEST);
      expect(merged.items[0].items[0].id).to.equal('user-ping');
      expect(merged.items[0].items[0].body.content).to.include('<tns:v>mine</tns:v>');
      expect(merged.items[1].items[0].body.content).to.include('<tns:v>string</tns:v>');
    });

    it('moves the requests of a binding that had one port into the folder of that port', async function () {
      const onePort = readRepro('i49.wsdl').replace(/<wsdl:port name="Test"[\s\S]*?<\/wsdl:port>/, ''),
        latest = { collection: (await convert(readRepro('i49.wsdl'))).collection },
        existing = { collection: (await convert(onePort)).collection };
      let merged;
      // With one port the only folder is flattened, so the request was at the root.
      expect(getLayout(existing.collection).items).to.deep.equal([['Ping', '{{ProdBaseUrl}}/ws/ping']]);
      edit(existing.collection.items[0]);
      merged = syncV3Collection(latest, existing).collection;
      expect(getLayout(merged)).to.deep.equal(PROD_TEST);
      expect(merged.items[0].items[0].id).to.equal('user-ping');
      expect(merged.items[0].items[0].body.content).to.include('<tns:v>mine</tns:v>');
      expect(merged.items[1].items[0].id).to.equal(undefined);
    });

    it('keeps a request of the user at the root when no new folder has it', async function () {
      const latest = { collection: (await convert(readRepro('i49.wsdl'))).collection },
        existing = { collection: { $kind: 'collection', name: 'Mine', items: [
          { $kind: 'soap-request', id: 'own', name: 'Mine', url: 'https://x.example.com', action: 'urn:x' }] } },
        merged = syncV3Collection(latest, existing).collection;
      expect(getLayout(merged).items).to.deep.equal(PROD_TEST.items.concat([['Mine', 'https://x.example.com']]));
    });

    it('leaves a copy the user made of a flattened request at the root, untouched', async function () {
      const onePort = readRepro('i49.wsdl').replace(/<wsdl:port name="Test"[\s\S]*?<\/wsdl:port>/, ''),
        latest = { collection: (await convert(readRepro('i49.wsdl'))).collection },
        existing = { collection: (await convert(onePort)).collection },
        copy = JSON.parse(JSON.stringify(existing.collection.items[0])),
        sameName = JSON.parse(JSON.stringify(existing.collection.items[0]));
      let merged;
      copy.id = 'user-copy';
      copy.name = 'Ping copy';
      copy.url = 'http://localhost:8088/mock';
      sameName.id = 'user-same-name';
      sameName.url = 'http://localhost:8088/other';
      existing.collection.items.push(copy, sameName);
      edit(existing.collection.items[0]);
      merged = syncV3Collection(latest, existing).collection;
      expect(merged.items.map((item) => { return item.name; })).to.deep.equal(['Prod', 'Test', 'Ping copy', 'Ping']);
      expect(merged.items[0].items[0].id).to.equal('user-ping');
      expect(merged.items[1].items[0].id).to.equal(undefined);
      expect(merged.items[2]).to.deep.equal(copy);
      expect(merged.items[3]).to.deep.equal(sameName);
    });

    it('moves no root request when the collection already has folders', async function () {
      const latest = { collection: (await convert(readRepro('i49.wsdl'))).collection },
        existing = JSON.parse(JSON.stringify(latest)),
        mine = JSON.parse(JSON.stringify(latest.collection.items[1].items[0]));
      let merged;
      mine.id = 'mine';
      mine.url = 'https://my-local-mock:1234/ws/ping';
      mine.headers = [{ key: 'X-Mine', value: '1' }];
      existing.collection.items = [existing.collection.items[0], mine];
      merged = syncV3Collection(latest, existing).collection;
      expect(merged.items.map((item) => { return item.name; })).to.deep.equal(['Prod', 'Test', 'Ping']);
      expect(merged.items[1].items[0].id).to.equal(undefined);
      expect(merged.items[2]).to.deep.equal(mine);
    });

    it('moves a flattened request into the folder of the port its URL names', async function () {
      const latest = { collection: (await convert(readRepro('i50-wsdl11.wsdl'))).collection },
        existing = { collection: { $kind: 'collection', name: 'Mine',
          items: [JSON.parse(JSON.stringify(latest.collection.items[0].items[0]))] } };
      let merged;
      // An older conversion wrote the US port's address out (issue 50).
      existing.collection.items[0].id = 'us-ping';
      existing.collection.items[0].url = 'HTTPS://US.example.com/ping';
      merged = syncV3Collection(latest, existing).collection;
      expect(getLayout(merged).items).to.deep.equal([
        { folder: 'EU.Main', requests: [['Ping', '{{EU.MainBaseUrl}}/ping']] },
        { folder: 'US.Main', requests: [['Ping', '{{US.MainBaseUrl}}/ping']] }
      ]);
      expect(merged.items[0].items[0].id).to.equal(undefined);
      expect(merged.items[1].items[0].id).to.equal('us-ping');
    });
  });
});
