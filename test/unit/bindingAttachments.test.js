const expect = require('chai').expect,
  {
    bindingUsesMTOM,
    getMultipartRelatedParts
  } = require('../../lib/utils/bindingAttachments'),
  {
    XMLParser
  } = require('../../lib/XMLParser');

/**
 * Parses a WSDL 1.1 document whose binding is the given xml
 * @param {string} bindingXML the binding element
 * @param {string} topLevelXML elements placed before the binding
 * @returns {object} the parsed document and its binding
 */
function parseBinding(bindingXML, topLevelXML = '') {
  const parsedXml = new XMLParser({}).parseToObject(
    '<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:p="http://schemas.xmlsoap.org/ws/2004/09/policy"' +
    ' xmlns:u="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd"' +
    ' xmlns:m="http://schemas.xmlsoap.org/wsdl/mime/" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/"' +
    ' xmlns:o="http://schemas.xmlsoap.org/ws/2004/09/policy/optimizedmimeserialization">' +
    topLevelXML + bindingXML + '</definitions>'
  );
  return { parsedXml, binding: parsedXml.definitions.binding };
}

describe('bindingAttachments bindingUsesMTOM', function () {
  const mtomPolicy = '<p:Policy u:Id="Mtom"><p:ExactlyOne><p:All><o:OptimizedMimeSerialization/></p:All>' +
    '</p:ExactlyOne></p:Policy>';

  it('Should find MTOM through a PolicyReference whatever the prefixes', function () {
    const { parsedXml, binding } = parseBinding('<binding name="b"><p:PolicyReference URI="#Mtom"/></binding>',
      mtomPolicy);
    expect(bindingUsesMTOM(parsedXml, binding)).to.equal(true);
  });

  it('Should find MTOM in a policy written inside the binding', function () {
    const { parsedXml, binding } = parseBinding('<binding name="b">' + mtomPolicy + '</binding>');
    expect(bindingUsesMTOM(parsedXml, binding)).to.equal(true);
  });

  it('Should not use MTOM when the binding references another policy', function () {
    const { parsedXml, binding } = parseBinding('<binding name="b"><p:PolicyReference URI="#Other"/></binding>',
      mtomPolicy + '<p:Policy u:Id="Other"><p:ExactlyOne><p:All/></p:ExactlyOne></p:Policy>');
    expect(bindingUsesMTOM(parsedXml, binding)).to.equal(false);
  });

  it('Should not use MTOM when the binding has no policy', function () {
    const { parsedXml, binding } = parseBinding('<binding name="b"/>', mtomPolicy);
    expect(bindingUsesMTOM(parsedXml, binding)).to.equal(false);
    expect(bindingUsesMTOM(parsedXml, undefined)).to.equal(false);
  });
});

describe('bindingAttachments getMultipartRelatedParts', function () {

  it('Should return every mime part except the one holding the SOAP body', function () {
    const { binding } = parseBinding('<binding name="b"><operation name="op"><input><m:multipartRelated>' +
      '<m:part><s:body parts="body" use="literal"/></m:part>' +
      '<m:part><m:content part="scan" type="application/pdf"/><m:content part="scan" type="image/png"/></m:part>' +
      '<m:part><m:content part="logo" type="image/*"/></m:part>' +
      '</m:multipartRelated></input></operation></binding>');
    expect(getMultipartRelatedParts(binding.operation, 'input')).to.deep.equal([
      { part: 'scan', contentType: 'application/pdf' },
      { part: 'logo', contentType: 'image/*' }
    ]);
  });

  it('Should return no parts for a plain SOAP body', function () {
    const { binding } = parseBinding('<binding name="b"><operation name="op"><input><s:body use="literal"/>' +
      '</input></operation></binding>');
    expect(getMultipartRelatedParts(binding.operation, 'input')).to.deep.equal([]);
    expect(getMultipartRelatedParts(undefined, 'input')).to.deep.equal([]);
  });

  it('Should skip a mime part without a part name', function () {
    const { binding } = parseBinding('<binding name="b"><operation name="op"><input><m:multipartRelated>' +
      '<m:part><m:content type="image/png"/></m:part></m:multipartRelated></input></operation></binding>');
    expect(getMultipartRelatedParts(binding.operation, 'input')).to.deep.equal([]);
  });
});
