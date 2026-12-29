const expect = require('chai').expect,
  path = require('path'),
  { syncV3Collection } = require('../../../lib/V3CollectionSync'),
  {
    CORPUS_DIR,
    convertFolder,
    convertWsdl,
    convertCorpus,
    readFolder,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    getExamples,
    validateConversion
  } = require('./helpers'),
  MODES = ['SOAP', 'HTTP'],
  SOAP11_ENVELOPE = 'xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"',
  SOAP12_ENVELOPE = 'xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"',
  SOAP12_CONTENT_TYPE = 'application/soap+xml; charset=utf-8',
  XML_CONTENT_TYPE = 'text/xml; charset=utf-8',
  GREET_REQUEST = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">\n' +
    '  <soap12:Body>\n' +
    '    <tns:greet xmlns:tns="urn:acme">string</tns:greet>\n' +
    '  </soap12:Body>\n' +
    '</soap12:Envelope>\n',
  GREET_FAULT = '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">\n' +
    '  <soap12:Body>\n' +
    '    <soap12:Fault>\n' +
    '      <soap12:Code>\n' +
    '        <soap12:Value>soap12:Receiver</soap12:Value>\n' +
    '      </soap12:Code>\n' +
    '      <soap12:Reason>\n' +
    '        <soap12:Text xml:lang="en">greetError fault</soap12:Text>\n' +
    '      </soap12:Reason>\n' +
    '      <soap12:Detail>\n' +
    '        <tns:greetError xmlns:tns="urn:acme">string</tns:greetError>\n' +
    '      </soap12:Detail>\n' +
    '    </soap12:Fault>\n' +
    '  </soap12:Body>\n' +
    '</soap12:Envelope>\n',
  UNKNOWN_SOAP_VERSION = {
    code: 'UNKNOWN_SOAP_VERSION',
    message: 'Binding "greeterSoap" has wsoap:version "2.0", which is neither "1.1" nor "1.2". It was converted as ' +
      'SOAP 1.2, the WSDL 2.0 default.',
    binding: 'greeterSoap',
    version: '2.0'
  };

/**
 * Converts a WSDL and returns its requests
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
 * Returns the headers of a v2.1 request or response as { key: value }
 * @param {Array} headers the Postman headers
 * @returns {object} the header values by key
 */
function headerValues(headers) {
  return (headers || []).reduce((values, header) => { return { ...values, [header.key]: header.value }; }, {});
}

/**
 * Returns the Content-Type of every response example of a request
 * @param {object} request the v3 or v2.1 request
 * @returns {Array} the Content-Type values
 */
function getExampleContentTypes(request) {
  return getExamples(request).map((example) => {
    return headerValues(example.raw.response ? example.raw.response.headers : example.raw.header)['Content-Type'];
  });
}

/**
 * Returns the SOAP version a request was generated for, from its envelope
 * @param {object} request the v3 or v2.1 request
 * @returns {string} '1.1' or '1.2'
 */
function getEnvelopeVersion(request) {
  const body = getRequestBody(request);
  if (body.includes(SOAP12_ENVELOPE)) {
    return '1.2';
  }
  return body.includes(SOAP11_ENVELOPE) ? '1.1' : undefined;
}

describe('Issue 38: a WSDL 2.0 SOAP binding without wsoap:version is SOAP 1.2', function () {
  MODES.forEach((requestType) => {
    describe(`${requestType} mode`, function () {
      it('generates SOAP 1.2 envelopes, faults and Content-Type for the repro', async function () {
        const { result, collection, requests } = await convert(readRepro('i38.wsdl'), requestType),
          [greet] = requests,
          examples = getExamples(greet);
        expect(requests.map((request) => { return request.name; })).to.deep.equal(['greet']);
        expect(getRequestBody(greet)).to.equal(GREET_REQUEST);
        expect(examples.map((example) => { return [example.name, example.statusCode]; }))
          .to.deep.equal([['greet response', 200], ['greet fault - greetError', 500]]);
        expect(examples[0].body).to.include(`<soap12:Envelope ${SOAP12_ENVELOPE}>`);
        expect(getExampleContentTypes(greet)).to.deep.equal([SOAP12_CONTENT_TYPE, SOAP12_CONTENT_TYPE]);
        expect(JSON.stringify(collection)).to.not.include('UNKNOWN_SOAP_VERSION');
        if (requestType === 'SOAP') {
          expect(greet.settings).to.deep.equal({ soapVersion: '1.2' });
          expect(greet.action).to.equal('urn:acme:greet');
          expect(examples[0].raw.response.headers[0].value).to.equal(SOAP12_CONTENT_TYPE);
          expect(examples[1].body).to.equal(GREET_FAULT);
          expect(result.warnings).to.deep.equal([]);
        }
        else {
          // The action goes in the media type for SOAP 1.2; SOAPAction is kept.
          expect(headerValues(greet.request.header)).to.deep.equal({
            'Content-Type': `${SOAP12_CONTENT_TYPE}; action="urn:acme:greet"`,
            SOAPAction: 'urn:acme:greet'
          });
          expect(headerValues(greet.response[0].originalRequest.header)['Content-Type'])
            .to.equal(`${SOAP12_CONTENT_TYPE}; action="urn:acme:greet"`);
          // v2.1 fault examples put the fault element directly in the Body (pre-existing).
          expect(examples[1].body).to.include('<soap12:Body>\n    <tns:greetError xmlns:tns="urn:acme">string' +
            '</tns:greetError>');
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('takes the version from wsoap:version, else from a SOAP 1.1 protocol URI, else 1.2', async function () {
        const cases = [
          ['i38.wsdl', '1.2'],
          ['i38-noProtocol.wsdl', '1.2'],
          ['i38-soap11Protocol.wsdl', '1.1'],
          ['i38-version11.wsdl', '1.1'],
          ['i38-version12.wsdl', '1.2'],
          ['i38-unknownVersion.wsdl', '1.2']
        ];
        for (const [fileName, version] of cases) {
          const { requests } = await convert(readRepro(fileName), requestType),
            contentType = version === '1.2' ? SOAP12_CONTENT_TYPE : XML_CONTENT_TYPE;
          expect(getEnvelopeVersion(requests[0]), fileName).to.equal(version);
          expect(getExampleContentTypes(requests[0]), fileName).to.deep.equal([contentType, contentType]);
          expect(getExamples(requests[0])[1].body, fileName).to.include(version === '1.2' ?
            '<soap12:Envelope' : '<soap:Envelope');
          if (requestType === 'SOAP') {
            expect(requests[0].settings.soapVersion, fileName).to.equal(version);
            expect(getExamples(requests[0])[1].body, fileName).to.include(version === '1.2' ?
              '<soap12:Value>soap12:Receiver</soap12:Value>' : '<faultcode>soap:Server</faultcode>');
          }
          else {
            expect(headerValues(requests[0].request.header)['Content-Type'], fileName).to.equal(version === '1.2' ?
              `${SOAP12_CONTENT_TYPE}; action="urn:acme:greet"` : XML_CONTENT_TYPE);
          }
        }
      });

      it('reports an unknown wsoap:version and converts the binding as SOAP 1.2', async function () {
        const { result, collection, requests } = await convert(readRepro('i38-unknownVersion.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.equal(GREET_REQUEST);
        expect(JSON.stringify(collection)).to.not.include('UNKNOWN_SOAP_VERSION');
        expect(JSON.stringify(collection)).to.not.include('neither');
        if (requestType === 'SOAP') {
          expect(requests[0].settings.soapVersion).to.equal('1.2');
          expect(result.warnings).to.deep.equal([UNKNOWN_SOAP_VERSION]);
        }
        else {
          expect(result.warnings).to.equal(undefined);
        }
      });

      it('the explicit wsoap:version="1.1" of headers-addressing stays SOAP 1.1', async function () {
        const { result } = await convertCorpus('wsdl20/headers-addressing.wsdl', { requestType }),
          requests = getRequests(getCollection(result)).filter((request) => {
            return getRequestBody(request) !== undefined;
          });
        expect(requests.length).to.be.above(0);
        requests.forEach((request) => {
          expect(getEnvelopeVersion(request), request.name).to.equal('1.1');
          if (requestType === 'SOAP') {
            expect(request.settings.soapVersion, request.name).to.equal('1.1');
          }
          else {
            expect(headerValues(request.request.header)['Content-Type'], request.name).to.equal(XML_CONTENT_TYPE);
          }
        });
      });

      it('the corpus WSDL 2.0 SOAP bindings without a 1.1 version become SOAP 1.2', async function () {
        const conversions = {
          'wsdl20-reservations.wsdl': (await convertCorpus('wsdl20-reservations.wsdl', { requestType })).result,
          'wsdl20/inheritance.wsdl': (await convertCorpus('wsdl20/inheritance.wsdl', { requestType })).result,
          'wsdl20/broken.wsdl': (await convertCorpus('wsdl20/broken.wsdl', { requestType })).result,
          'wsdl20/imports': (await convertFolder(readFolder(path.join(CORPUS_DIR, 'wsdl20/imports'), 'root.wsdl'),
            { requestType })).result
        };
        Object.entries(conversions).forEach(([name, result]) => {
          // inheritance's diamondHTTPBinding (httpEndpoint) is not a SOAP binding.
          const soapRequests = getRequests(getCollection(result)).filter((request) => {
            return (/<soap(12)?:Envelope/).test(getRequestBody(request) || '') && (request.$kind ?
              request.$kind === 'soap-request' : !JSON.stringify(request.request.url).includes('httpEndpoint'));
          });
          expect(soapRequests.length, name).to.be.above(0);
          soapRequests.forEach((request) => {
            expect(getEnvelopeVersion(request), `${name} ${request.name}`).to.equal('1.2');
          });
        });
        expect(getExamples(getRequests(getCollection(conversions['wsdl20-reservations.wsdl']))[0])
          .map((example) => { return example.name; }))
          .to.include('opCheckAvailability fault - invalidDataError');
      });

      it('writes the mustUnderstand of a wsoap:header with the SOAP 1.2 envelope prefix', async function () {
        const { requests } = await convert(readRepro('i38-header.wsdl'), requestType);
        expect(getRequestBody(requests[0])).to.equal('<?xml version="1.0" encoding="utf-8"?>\n' +
          '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">\n' +
          '  <soap12:Header>\n' +
          '    <tns:token xmlns:tns="urn:acme" soap12:mustUnderstand="1">string</tns:token>\n' +
          '  </soap12:Header>\n' +
          '  <soap12:Body>\n' +
          '    <tns:greet xmlns:tns="urn:acme">string</tns:greet>\n' +
          '  </soap12:Body>\n' +
          '</soap12:Envelope>\n');
      });

      it('a SOAP 1.1 and a defaulted SOAP 1.2 binding of one interface keep their own envelopes', async function () {
        const content = readRepro('i38-twoBindings.wsdl'),
          // The SOAP 1.2 binding first, so a cache keyed without the protocol would hand its envelope to the other.
          swapped = content.replace(new RegExp('(<binding name="greeterSoap11"[\\s\\S]*?</binding>)(\\s*)' +
            '(<binding name="greeterSoap"[\\s\\S]*?</binding>)'), '$3$2$1');
        expect(swapped).to.not.equal(content);
        for (const wsdl of [content, swapped]) {
          const { requests } = await convert(wsdl, requestType),
            byUrl = (fragment) => {
              return requests.find((request) => {
                return JSON.stringify(request.url || request.request.url).includes(fragment);
              });
            },
            soap11 = byUrl('ep11BaseUrl'),
            soap12 = byUrl('{{epBaseUrl}}');
          expect(getEnvelopeVersion(soap11)).to.equal('1.1');
          expect(getRequestBody(soap11)).to.include('<tns:token xmlns:tns="urn:acme" soap:mustUnderstand="1">');
          expect(getEnvelopeVersion(soap12)).to.equal('1.2');
          expect(getRequestBody(soap12)).to.include('<tns:token xmlns:tns="urn:acme" soap12:mustUnderstand="1">');
          expect(getExamples(soap11).map((example) => { return example.body; }).join(''))
            .to.not.include('soap12:');
          expect(getExamples(soap12).map((example) => { return example.body; }).join(''))
            .to.not.include('<soap:');
        }
      });
    });
  });

  it('leaves the HTTP-mode Content-Type of WSDL 1.1 SOAP 1.2 bindings as it was', async function () {
    const { requests } = await convert(readRepro('i23-soap12.wsdl'), 'HTTP');
    expect(requests.length).to.be.above(0);
    requests.forEach((request) => {
      expect(getEnvelopeVersion(request), request.name).to.equal('1.2');
      expect(headerValues(request.request.header)['Content-Type'], request.name).to.equal(XML_CONTENT_TYPE);
      expect(getExampleContentTypes(request).every((value) => { return value === XML_CONTENT_TYPE; }), request.name)
        .to.equal(true);
    });
  });

  it('validateTransaction matches the SOAP 1.2 requests and examples with no mismatch', async function () {
    for (const fileName of ['i38.wsdl', 'i38-header.wsdl', 'i38-unknownVersion.wsdl', 'i38-noProtocol.wsdl']) {
      expect(await validateConversion([{ fileName: '/s.wsdl', content: readRepro(fileName) }]), fileName)
        .to.deep.equal({
          endpoints: [{ name: 'greet', endpoint: 'POST soap12 greet', mismatches: [], responses: [[], []] }],
          missing: []
        });
    }
    expect(await validateConversion([{ fileName: '/s.wsdl', content: readRepro('i38-soap11Protocol.wsdl') }]))
      .to.deep.equal({
        endpoints: [{ name: 'greet', endpoint: 'POST soap greet', mismatches: [], responses: [[], []] }],
        missing: []
      });
  });
});

describe('Issue 38: syncV3Collection updates a request whose SOAP version changed', function () {
  /**
   * Builds a v3 collection with the given soap-requests at its root
   * @param {Array} items [name, soapVersion, action, id]
   * @returns {object} the sync input
   */
  function collectionOf(items) {
    return { collection: { $kind: 'collection', name: 'c', items: items.map(([name, soapVersion, action, id]) => {
      return { $kind: 'soap-request', name, id, action, url: 'https://x.test', settings: { soapVersion },
        body: { content: `<soap:Envelope xmlns:soap="${soapVersion}"/>` } };
    }) } };
  }

  it('keeps the request, its id and scripts when its binding becomes SOAP 1.2', async function () {
    // The repro with wsoap:version="1.1" is what the converter gave before issue 38.
    const before = getCollection((await convertWsdl(readRepro('i38-version11.wsdl'), { requestType: 'SOAP' }))
        .result),
      latest = getCollection((await convertWsdl(readRepro('i38.wsdl'), { requestType: 'SOAP' })).result),
      renamed = JSON.parse(JSON.stringify(before));
    getRequests(before).forEach((request) => {
      request.id = 'user-greet';
      request.scripts = [{ type: 'afterResponse', code: 'pm.test()' }];
    });
    getRequests(renamed).forEach((request) => {
      request.id = 'user-renamed';
      request.name = 'my greet';
    });
    // A renamed request is found by its action; the definition owns the name.
    [[before, 'user-greet'], [renamed, 'user-renamed']].forEach(([existing, id]) => {
      const requests = getRequests(syncV3Collection({ collection: latest }, { collection: existing }).collection);
      expect(requests.map((request) => { return [request.name, request.id, request.settings.soapVersion]; }), id)
        .to.deep.equal([['greet', id, '1.2']]);
      expect(requests[0].body.content, id).to.include(`<soap12:Envelope ${SOAP12_ENVELOPE}>`);
      expect(getExamples(requests[0]).map((example) => { return example.name; }), id)
        .to.deep.equal(['greet response', 'greet fault - greetError']);
    });
    expect(getRequests(syncV3Collection({ collection: latest }, { collection: before }).collection)[0].scripts)
      .to.deep.equal([{ type: 'afterResponse', code: 'pm.test()' }]);
  });

  it('never pairs across versions by an action a SOAP 1.1 and a SOAP 1.2 binding share', async function () {
    // The existing collection has only the 1.1 requests and a user's copy of 1.1 Add; the definition now adds the
    // 1.2 binding, whose Add has the same SOAPAction.
    const content = require('fs').readFileSync(path.join(__dirname, '../../data/validWSDLs11',
        'calculator-soap11and12.wsdl'), 'utf8'),
      latest = getCollection((await convertWsdl(content, { requestType: 'SOAP', folderStrategy: 'No folders' }))
        .result),
      existing = JSON.parse(JSON.stringify(latest)),
      summary = (collection) => {
        return collection.items.map((item) => { return [item.name, item.settings.soapVersion, item.id || 'new']; });
      },
      sync = (options) => {
        return summary(syncV3Collection({ collection: latest }, { collection: existing }, options).collection);
      },
      paired = [['Add', '1.1', 'e0'], ['Subtract', '1.1', 'e1'], ['Multiply', '1.1', 'e2'], ['Divide', '1.1', 'e3'],
        ['Add', '1.2', 'new'], ['Subtract', '1.2', 'new'], ['Multiply', '1.2', 'new'], ['Divide', '1.2', 'new']];
    existing.items = existing.items.filter((item) => { return item.settings.soapVersion === '1.1'; });
    existing.items.forEach((item, index) => { item.id = `e${index}`; });
    expect(existing.items.map((item) => { return item.name; }))
      .to.deep.equal(['Add', 'Subtract', 'Multiply', 'Divide']);
    existing.items.push({ ...JSON.parse(JSON.stringify(existing.items[0])), name: 'Add Copy', id: 'userCopy' });
    latest.items.forEach((item) => { delete item.id; });
    expect(sync({})).to.deep.equal([...paired, ['Add Copy', '1.1', 'userCopy']]);
    expect(sync({ deleteOrphanedRequests: true })).to.deep.equal(paired);
  });

  it('still pairs a SOAP 1.1 and a SOAP 1.2 request of one operation each with its own version', function () {
    const latest = collectionOf([['greet', '1.1', 'urn:a'], ['greet', '1.2', 'urn:a']]),
      existing = collectionOf([['greet', '1.2', 'urn:a', 'old12'], ['greet', '1.1', 'urn:a', 'old11']]),
      byAction = collectionOf([['a1', '1.1', 'urn:a'], ['a2', '1.2', 'urn:a']]),
      existingByAction = collectionOf([['b2', '1.2', 'urn:a', 'old12'], ['b1', '1.1', 'urn:a', 'old11']]),
      pairs = (result) => {
        return result.collection.items.map((item) => { return [item.settings.soapVersion, item.id]; });
      };
    expect(pairs(syncV3Collection(latest, existing))).to.deep.equal([['1.1', 'old11'], ['1.2', 'old12']]);
    // The same action on both versions is not unique across versions, so renamed ones are not paired across.
    expect(pairs(syncV3Collection(byAction, existingByAction)))
      .to.deep.equal([['1.1', 'old11'], ['1.2', 'old12']]);
    expect(pairs(syncV3Collection(collectionOf([['greet', '1.2', 'urn:a']]),
      collectionOf([['greet', '1.1', 'urn:a', 'old11']])))).to.deep.equal([['1.2', 'old11']]);
  });
});
