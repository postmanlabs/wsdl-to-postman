const expect = require('chai').expect,
  {
    convertWsdl,
    readRepro,
    getCollection,
    getRequests,
    getRequestBody,
    validateConversion
  } = require('./helpers');

/**
 * Converts a WSDL in SOAP mode and returns its requests by folder
 * @param {string} fileName the repro file name
 * @returns {Promise<object>} { result, requests: { <folder>: <first request> } }
 */
async function convert(fileName) {
  const { result } = await convertWsdl(readRepro(fileName)),
    requests = {};
  getCollection(result).items.forEach((folder) => { requests[folder.name] = folder.items[0]; });
  return { result, requests };
}

describe('Issue 56: each port copy evaluates its own port\'s MTOM policy', function () {
  it('port-level MTOM policy enables MTOM', async function () {
    const { result, requests } = await convert('i56.wsdl');
    expect(requests.PortMtom.url).to.equal('{{PortMtomBaseUrl}}/b');
    expect(requests.PortMtom.settings).to.deep.equal({ soapVersion: '1.1', attachmentMode: 'mtom' });
    expect(requests.BindingMtom.settings).to.deep.equal({ soapVersion: '1.1', attachmentMode: 'mtom' });
    expect(requests.PortMtom.body).to.deep.equal(requests.BindingMtom.body);
    expect(result.warnings).to.deep.equal([]);
  });

  it('two ports on one binding, one with port-level MTOM', async function () {
    const { requests } = await convert('i56-twoPorts.wsdl');
    expect(Object.keys(requests)).to.deep.equal(['Plain', 'Mtom']);
    expect(requests.Mtom.settings).to.deep.equal({ soapVersion: '1.1', attachmentMode: 'mtom' });
    expect(requests.Plain.settings).to.deep.equal({ soapVersion: '1.1' });
    // MTOM only changes how the runtime sends the envelope, so both copies have the same body.
    expect(requests.Mtom.body).to.deep.equal(requests.Plain.body);
  });

  it('a port-level wsp:PolicyReference to a top-level MTOM policy enables MTOM', async function () {
    const { requests } = await convert('i56-policyReference.wsdl');
    expect(requests.Referenced.settings).to.deep.equal({ soapVersion: '1.1', attachmentMode: 'mtom' });
    expect(requests.Plain.settings).to.deep.equal({ soapVersion: '1.1' });
  });

  it('a WSDL 2.0 endpoint-level MTOM policy enables MTOM for that endpoint only', async function () {
    const { requests } = await convert('i56-wsdl20.wsdl');
    expect(requests.Mtom.settings).to.deep.equal({ soapVersion: '1.2', attachmentMode: 'mtom' });
    expect(requests.Plain.settings).to.deep.equal({ soapVersion: '1.2' });
  });

  it('HTTP mode gives both copies the same request, which validates', async function () {
    const { result } = await convertWsdl(readRepro('i56-twoPorts.wsdl'), { requestType: 'HTTP' }),
      requests = getRequests(getCollection(result)),
      validation = await validateConversion([{ fileName: '/s.wsdl', content: readRepro('i56-twoPorts.wsdl') }]);
    expect(requests).to.have.length(2);
    expect(getRequestBody(requests[1])).to.equal(getRequestBody(requests[0]));
    expect(validation.missing).to.deep.equal([]);
    validation.endpoints.forEach((endpoint) => { expect(endpoint.mismatches).to.deep.equal([]); });
  });
});
