const expect = require('chai').expect,
  fs = require('fs'),
  {
    convert,
    syncV3Collection
  } = require('../../index'),
  CALCULATOR = 'test/data/validWSDLs11/calculator-soap11and12.wsdl',
  PHOTOS = 'test/data/attachments/swaPhotoService.wsdl',
  isAdd11 = (item) => { return item.name === 'Add' && item.settings && item.settings.soapVersion === '1.1'; },
  isAdd12 = (item) => { return item.name === 'Add' && item.settings && item.settings.soapVersion === '1.2'; };

/**
 * Converts a fixture with requestType SOAP
 * @param {string} fixturePath path to the WSDL from the repository root
 * @returns {object} the {collection} definition
 */
function generate(fixturePath) {
  let definition;
  convert({ type: 'string', data: fs.readFileSync(fixturePath, 'utf8') }, { requestType: 'SOAP' }, (error, result) => {
    if (error) {
      throw error;
    }
    definition = result.output[0].data;
  });
  return definition;
}

/**
 * Returns a copy where every node has an id, as the collection service exports it
 * @param {object} definition a {collection} definition
 * @returns {object} the copy with ids
 */
function withIds(definition) {
  let counter = 0;
  const assign = (node) => {
    node.id = `id-${++counter}`;
    (node.items || []).forEach(assign);
    (node.examples || []).forEach(assign);
  };
  definition = structuredClone(definition);
  assign(definition.collection);
  return definition;
}

/**
 * Finds a node by name at any depth
 * @param {object} group a collection or folder
 * @param {function} predicate the match
 * @returns {object|undefined} the node
 */
function find(group, predicate) {
  for (const item of group.items || []) {
    if (predicate(item)) {
      return item;
    }
    const nested = find(item, predicate);
    if (nested) {
      return nested;
    }
  }
  return undefined;
}

describe('syncV3Collection', function () {

  it('Should be exported from the package entry point', function () {
    expect(syncV3Collection).to.be.a('function');
  });

  it('Should return the latest collection when there is no existing collection', function () {
    const latest = generate(CALCULATOR);
    expect(syncV3Collection(latest, undefined)).to.deep.equal(latest);
    expect(syncV3Collection(latest, {})).to.deep.equal(latest);
  });

  it('Should change nothing when neither the definition nor the collection changed', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest);
    expect(syncV3Collection(latest, existing)).to.deep.equal(existing);
  });

  it('Should change nothing on an unchanged definition for every valid fixture', function () {
    const fixtures = ['test/data/validWSDLs11', 'test/data/validWSDLs20']
      .reduce((paths, folder) => {
        return paths.concat(fs.readdirSync(folder).map((file) => { return `${folder}/${file}`; }));
      }, ['test/data/InProgress/cdas.wsdl']);
    fixtures.forEach((fixture) => {
      convert({ type: 'string', data: fs.readFileSync(fixture, 'utf8') }, { requestType: 'SOAP' }, (error, result) => {
        expect(error, fixture).to.equal(null);
        if (!result.result) {
          return;
        }
        const existing = withIds(result.output[0].data);
        expect(syncV3Collection(result.output[0].data, existing), fixture).to.deep.equal(existing);
      });
    });
  });

  it('Should not mutate its inputs', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11);
    existingAdd.body.attachments = [{ cid: 'a', src: 'a.png' }];
    existingAdd.name = 'Renamed';

    let latestCopy = structuredClone(latest),
      existingCopy = structuredClone(existing),
      merged = syncV3Collection(latest, existing, { syncExamples: false, deleteOrphanedRequests: true });
    expect(latest).to.deep.equal(latestCopy);
    expect(existing).to.deep.equal(existingCopy);
    expect(find(merged.collection, (item) => { return item.id === existingAdd.id; }).body)
      .to.not.equal(existingAdd.body);
  });

  it('Should take what the definition owns and keep what the user owns', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11),
      latestAdd = find(latest.collection, isAdd11),
      userFields = {
        headers: [{ key: 'X-Trace', value: '{{trace}}' }],
        scripts: [{ type: 'afterResponse', code: 'pm.test("ok", () => {});' }],
        auth: { type: 'basic', credentials: [{ key: 'username', value: 'me' }] },
        schema: { source: 'specification', specificationId: 'spec-1' }
      };

    Object.assign(existingAdd, structuredClone(userFields));
    existingAdd.description = 'My notes';
    existingAdd.settings.strictSSL = false;
    existingAdd.url = 'https://old.example.com';
    latestAdd.action = 'http://tempuri.org/AddV2';
    latestAdd.description = 'Adds two numbers';

    let merged = find(syncV3Collection(latest, existing).collection, (item) => {
      return item.id === existingAdd.id;
    });
    expect(merged).to.deep.include(userFields);
    expect(merged.name).to.equal('Add');
    expect(merged.description).to.equal('Adds two numbers');
    expect(merged.url).to.equal(latestAdd.url);
    expect(merged.action).to.equal('http://tempuri.org/AddV2');
    expect(merged.settings).to.deep.equal({ soapVersion: '1.1', strictSSL: false });
  });

  it('Should put back the definition name on a request the user renamed, without a duplicate', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11);
    existingAdd.name = 'Add two numbers';

    let merged = syncV3Collection(latest, existing).collection,
      folder = merged.items.find((item) => { return item.name === 'CalculatorSoap'; });
    expect(folder.items).to.have.length(4);
    expect(find(merged, (item) => { return item.id === existingAdd.id; }).name).to.equal('Add');
  });

  it('Should rename a request when the definition renames its operation and keeps the SOAP action', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11);
    find(latest.collection, isAdd11).name = 'AddNumbers';

    let merged = syncV3Collection(latest, existing).collection,
      folder = merged.items.find((item) => { return item.name === 'CalculatorSoap'; });
    expect(folder.items).to.have.length(4);
    expect(find(merged, (item) => { return item.id === existingAdd.id; }).name).to.equal('AddNumbers');
  });

  it('Should keep the values the user typed in the envelope while taking its shape from the definition', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11),
      latestAdd = find(latest.collection, isAdd11);
    existingAdd.body.content = existingAdd.body.content
      .replace('<intA>100</intA>', '<intA>007</intA>')
      .replace('<intB>100</intB>', '<intB>{{second}}</intB>');
    latestAdd.body.content = latestAdd.body.content
      .replace('<intB>100</intB>', '<intB>100</intB>\n      <intC>100</intC>');

    let mergedContent = find(syncV3Collection(latest, existing).collection, isAdd11).body.content;
    expect(mergedContent).to.include('<intA>007</intA>');
    expect(mergedContent).to.include('<intB>{{second}}</intB>');
    expect(mergedContent).to.include('<intC>100</intC>');
    expect(mergedContent.startsWith('<?xml version="1.0" encoding="utf-8"?>\n')).to.equal(true);
  });

  it('Should drop envelope elements the definition removed', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11),
      latestAdd = find(latest.collection, isAdd11);
    existingAdd.body.content = existingAdd.body.content.replace('<intA>100</intA>', '<intA>5</intA>');
    latestAdd.body.content = latestAdd.body.content.replace(/\s*<intB>100<\/intB>/, '');

    let mergedContent = find(syncV3Collection(latest, existing).collection, isAdd11).body.content;
    expect(mergedContent).to.include('<intA>5</intA>');
    expect(mergedContent).to.not.include('intB');
  });

  it('Should take the definition envelope when the user envelope is not valid XML', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest);
    find(existing.collection, isAdd11).body.content = '<soap:Envelope><unclosed>';
    expect(find(syncV3Collection(latest, existing).collection, isAdd11).body.content)
      .to.equal(find(latest.collection, isAdd11).body.content);
  });

  it('Should replace the user values with the definition values when syncExamples is on', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11);
    existingAdd.body.content = existingAdd.body.content.replace('<intA>100</intA>', '<intA>5</intA>');
    existingAdd.examples[0].response.body.content = existingAdd.examples[0].response.body.content
      .replace('<AddResult>100</AddResult>', '<AddResult>8</AddResult>');

    let mergedAdd = find(syncV3Collection(latest, existing, { syncExamples: true }).collection, isAdd11);
    expect(mergedAdd.body.content).to.equal(find(latest.collection, isAdd11).body.content);
    expect(mergedAdd.examples[0].response.body.content)
      .to.equal(find(latest.collection, isAdd11).examples[0].response.body.content);
  });

  it('Should pair examples by status code, keep their ids and values, and take their names', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11),
      generatedExample = existingAdd.examples[0];
    generatedExample.name = 'My example';
    generatedExample.description = 'kept';
    generatedExample.response.body.content = generatedExample.response.body.content
      .replace('<AddResult>100</AddResult>', '<AddResult>8</AddResult>');

    let mergedExample = find(syncV3Collection(latest, existing).collection, isAdd11).examples[0];
    expect(mergedExample.id).to.equal(generatedExample.id);
    expect(mergedExample.name).to.equal('Add response');
    expect(mergedExample.description).to.equal('kept');
    expect(mergedExample.response.body.content).to.include('<AddResult>8</AddResult>');
  });

  it('Should keep extra examples with a status code the definition has and remove the others', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      existingAdd = find(existing.collection, isAdd11),
      sameStatus = {
        $kind: 'soap-example', id: 'user-200', name: 'Big numbers',
        response: { statusCode: 200, statusText: 'OK' }
      },
      otherStatus = {
        $kind: 'soap-example', id: 'user-418', name: 'Teapot',
        response: { statusCode: 418, statusText: 'I am a teapot' }
      };
    existingAdd.examples.push(sameStatus, otherStatus);

    let mergedExamples = find(syncV3Collection(latest, existing).collection, isAdd11).examples;
    expect(mergedExamples.map((example) => { return example.id; }))
      .to.deep.equal([existingAdd.examples[0].id, 'user-200']);
  });

  it('Should remove requests and folders the definition no longer has when deleteOrphanedRequests is on', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      latestFolder = latest.collection.items.find((folder) => { return folder.name === 'CalculatorSoap'; }),
      removedName = latestFolder.items.shift().name;
    latest.collection.items = [latestFolder];
    existing.collection.items.push({ $kind: 'graphql-request', id: 'gql', name: 'Mine' });

    let merged = syncV3Collection(latest, existing, { deleteOrphanedRequests: true }).collection;
    expect(merged.items.map((item) => { return item.name; })).to.deep.equal(['CalculatorSoap']);
    expect(merged.items[0].items.map((item) => { return item.name; })).to.not.include(removedName);
    expect(merged.items[0].items).to.have.length(3);
    expect(merged.items[0].id).to.equal(
      existing.collection.items.find((folder) => { return folder.name === 'CalculatorSoap'; }).id
    );
  });

  it('Should keep the root name and id, and take the root description', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest);
    existing.collection.name = 'My calculator';
    latest.collection.description = 'New description';
    let merged = syncV3Collection(latest, existing).collection;
    expect(merged.name).to.equal('My calculator');
    expect(merged.id).to.equal(existing.collection.id);
    expect(merged.description).to.equal('New description');
  });

  it('Should upsert variables by key and never replace a secret value', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest);
    existing.collection.variables = [
      { key: 'CalculatorSoapBaseUrl', value: 'https://staging.example.com' },
      { key: 'CalculatorSoap12BaseUrl', secret: true, value: 'kept' },
      { key: 'token', value: 'abc' }
    ];
    expect(syncV3Collection(latest, existing).collection.variables).to.deep.equal([
      { key: 'CalculatorSoapBaseUrl', value: 'http://www.dneonline.com' },
      { key: 'CalculatorSoap12BaseUrl', secret: true, value: 'kept' },
      { key: 'token', value: 'abc' }
    ]);
  });

  it('Should never pair a SOAP 1.1 request with a SOAP 1.2 request', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest);
    latest.collection.items = latest.collection.items.filter((folder) => { return folder.name === 'CalculatorSoap'; });
    // Both versions now sit in one folder with the same names and actions.
    latest.collection.items[0].items.push(...structuredClone(
      existing.collection.items.find((folder) => { return folder.name === 'CalculatorSoap12'; }).items
    ).map((item) => {
      delete item.id;
      item.examples.forEach((example) => { delete example.id; });
      return item;
    }));
    existing.collection.items = existing.collection.items.filter((folder) => {
      return folder.name === 'CalculatorSoap';
    });

    let merged = syncV3Collection(latest, existing).collection.items[0];
    expect(find(merged, isAdd11).id).to.equal(find(existing.collection, isAdd11).id);
    expect(find(merged, isAdd12)).to.not.have.property('id');
  });

  it('Should add new operations without ids and keep requests the definition no longer has by default', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      latestFolder = latest.collection.items.find((folder) => { return folder.name === 'CalculatorSoap'; }),
      existingFolder = existing.collection.items.find((folder) => { return folder.name === 'CalculatorSoap'; }),
      removed = latestFolder.items.shift(),
      added = { ...structuredClone(latestFolder.items[0]), name: 'Modulo', action: 'http://tempuri.org/Modulo' };
    latestFolder.items.push(added);

    let mergedFolder = syncV3Collection(latest, existing).collection.items
      .find((folder) => { return folder.name === 'CalculatorSoap'; });
    expect(mergedFolder.id).to.equal(existingFolder.id);
    expect(mergedFolder.items.map((item) => { return item.name; }))
      .to.deep.equal([...latestFolder.items.map((item) => { return item.name; }), removed.name]);
    expect(mergedFolder.items.find((item) => { return item.name === 'Modulo'; })).to.not.have.property('id');
    expect(mergedFolder.items[mergedFolder.items.length - 1].id)
      .to.equal(existingFolder.items.find((item) => { return item.name === removed.name; }).id);
  });

  it('Should keep attachment files the user picked and attachment rows the user added', function () {
    const latest = generate(PHOTOS),
      existing = withIds(latest),
      isUpload = (item) => { return item.name === 'UploadPhoto'; },
      existingUpload = find(existing.collection, isUpload);
    existingUpload.body.attachments = [
      { cid: 'thumbnail=2@postman', src: 'images/thumb.png', contentType: 'image/png', disabled: true },
      { cid: 'photo=1@postman', src: 'postman-cloud:///file-1', contentType: 'image/gif', description: 'Holiday' },
      { cid: 'signature', src: 'sig.p7s' }
    ];

    expect(find(syncV3Collection(latest, existing).collection, isUpload).body.attachments).to.deep.equal([
      { cid: 'photo=1@postman', src: 'postman-cloud:///file-1', contentType: 'image/jpeg', description: 'Holiday' },
      // The definition gives no type for image/*, so the type the user chose stays.
      { cid: 'thumbnail=2@postman', src: 'images/thumb.png', contentType: 'image/png', disabled: true },
      { cid: 'signature', src: 'sig.p7s' }
    ]);
  });

  it('Should keep the attachment rows of a collection whose cids are bare part names, under the new cids', function () {
    const latest = generate(PHOTOS),
      existing = withIds(latest),
      isUpload = (item) => { return item.name === 'UploadPhoto'; },
      existingUpload = find(existing.collection, isUpload);
    // Before WS-I R2933 Content-IDs, the converter named each attachment after its part.
    existingUpload.body.attachments = [
      { cid: 'thumbnail', src: 'images/thumb.png', contentType: 'image/png', disabled: true },
      { cid: 'photo', src: 'postman-cloud:///file-1', contentType: 'image/gif', description: 'Holiday' },
      { cid: 'signature', src: 'sig.p7s' }
    ];

    expect(find(syncV3Collection(latest, existing).collection, isUpload).body.attachments).to.deep.equal([
      { cid: 'photo=1@postman', src: 'postman-cloud:///file-1', contentType: 'image/jpeg', description: 'Holiday' },
      { cid: 'thumbnail=2@postman', src: 'images/thumb.png', contentType: 'image/png', disabled: true },
      { cid: 'signature', src: 'sig.p7s' }
    ]);
  });

  it('Should take the attachment mode of the definition and keep a mode the user set otherwise', function () {
    const latest = generate(PHOTOS),
      existing = withIds(latest),
      existingUpload = find(existing.collection, (item) => { return item.name === 'UploadPhoto'; }),
      existingGet = find(existing.collection, (item) => { return item.name === 'GetPhoto'; });
    existingUpload.settings.attachmentMode = 'mtom';
    existingGet.settings.attachmentMode = 'mtom';

    let merged = syncV3Collection(latest, existing).collection;
    expect(find(merged, (item) => { return item.id === existingUpload.id; }).settings.attachmentMode).to.equal('swa');
    expect(find(merged, (item) => { return item.id === existingGet.id; }).settings.attachmentMode).to.equal('mtom');
  });

  it('Should keep auth the user removed or changed, and add generated auth to a request without auth', function () {
    const latest = generate('test/data/auth/usernameToken/UsernameToken.wsdl'),
      existing = withIds(latest),
      existingRequests = existing.collection.items[0].items || existing.collection.items;
    existingRequests[0].auth = { type: 'noauth' };
    delete existingRequests[1].auth;

    let merged = syncV3Collection(latest, existing).collection,
      mergedRequests = merged.items[0].items || merged.items;
    expect(mergedRequests[0].auth).to.deep.equal({ type: 'noauth' });
    expect(mergedRequests[1].auth.type).to.equal('ws-security');
  });

  it('Should merge http-request headers and bodies by name and take the method and url', function () {
    const latest = { collection: { $kind: 'collection', name: 'c', items: [{
        $kind: 'http-request', name: 'Get', method: 'POST', url: '{{base}}/v2',
        headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
        body: { type: 'urlencoded', content: [{ key: 'city', value: 'string' }, { key: 'zip', value: 'string' }] }
      }] } },
      existing = { collection: { $kind: 'collection', id: 'root', name: 'c', items: [{
        $kind: 'http-request', id: 'r1', name: 'Get', method: 'GET', url: '{{base}}/v1',
        headers: [{ key: 'content-type', value: 'text/plain', disabled: true }, { key: 'X-Mine', value: '1' }],
        body: { type: 'urlencoded', content: [{ key: 'city', value: 'Austin' }, { key: 'state', value: 'TX' }] }
      }] } };

    expect(syncV3Collection(latest, existing).collection.items[0]).to.deep.equal({
      $kind: 'http-request', id: 'r1', name: 'Get', method: 'POST', url: '{{base}}/v2',
      headers: [{ key: 'Content-Type', value: 'text/plain', disabled: true }, { key: 'X-Mine', value: '1' }],
      body: { type: 'urlencoded', content: [{ key: 'city', value: 'Austin' }, { key: 'zip', value: 'string' }] }
    });
    expect(syncV3Collection(latest, existing, { syncExamples: true }).collection.items[0]).to.deep.include({
      headers: [
        { key: 'Content-Type', value: 'application/x-www-form-urlencoded', disabled: true },
        { key: 'X-Mine', value: '1' }
      ],
      body: latest.collection.items[0].body
    });
  });

  it('Should keep items of other kinds the user added by default', function () {
    const latest = generate(CALCULATOR),
      existing = withIds(latest),
      userRequest = { $kind: 'graphql-request', id: 'gql', name: 'Mine' };
    existing.collection.items.push(userRequest);
    let merged = syncV3Collection(latest, existing).collection;
    expect(merged.items[merged.items.length - 1]).to.deep.equal(userRequest);
  });
});
