# wsdl-to-postman

Enables Postman support of the WSDL specification
browserify index.js --standalone xsd2jsonschemafaker > xsd2jsonschemafaker.js

### Options:

Check out complete list of options and their usage at [OPTIONS.md](/OPTIONS.md)

## SOAP requests (v3 collections)

With `requestType: 'SOAP'` the converter generates a Postman v3 collection instead of a v2.1 one. SOAP 1.1 and 1.2 operations become `soap-request` items, and operations bound to plain HTTP become `http-request` items.

```javascript
const { convert } = require('@postman/wsdl-to-postman');

convert({ type: 'string', data: wsdl }, { requestType: 'SOAP' }, (err, result) => {
  // result.output[0] is { type: 'collection', collectionVersion: 'v3', data: { collection } }
});
```

- The SOAP version goes in `settings.soapVersion` and the SOAP action in `action`. No `Content-Type` or `SOAPAction` header is written, because the runtime derives both.
- `mime:multipartRelated` input parts become `body.attachments` rows with `settings.attachmentMode: 'swa'`, and only the SOAP body part goes in the envelope. A binding that references a `wsoma:OptimizedMimeSerialization` policy gets `settings.attachmentMode: 'mtom'`.
- A `sp:UsernameToken` policy becomes `ws-security` auth with empty credentials, instead of a `wsse:Security` header in the envelope. SAML and transport binding headers stay in the envelope.
- Each output becomes a `soap-example` with status 200, and each fault becomes one with status 500 and a `soap:Fault` envelope.
- Each `soap:headerfault` element (once, however many headers declare it) becomes a `soap-example` named `<operation> header fault - <element>`, after the fault examples, with status 500, the header fault element in `soap:Header` and a `soap:Fault` without `detail` in `soap:Body`.
- Sample values are the same on every run, so regenerating from an unchanged definition gives the same collection.

### Conversion warnings

A successful SOAP-mode conversion also returns `result.warnings`, the problems the converter tolerated while generating the collection. It is always an array, and `[]` for a clean definition. Each entry is `{ code, message, ...component names }`: a stable code, a readable message, and the names of the WSDL components involved. Identical entries are reported once. Warnings are never written into a collection, folder or request description, which holds only the definition's own documentation. The v2.1 (`requestType: 'HTTP'`) result has no `warnings` field.

The converter can emit these codes:

| Code | Meaning |
| --- | --- |
| `PORTTYPE_NOT_FOUND` | A WSDL 1.1 binding references a portType that is not defined, so its requests are generated from the binding and port with an empty Body and no examples. The entry names the `binding` and the `portType` as written, and the message names the `wsdl:import` it was expected from when one with a `location` has the namespace of its prefix and was not loaded. |
| `PORTTYPE_OPERATION_NOT_FOUND` | A WSDL 1.1 binding operation has no operation of the same name in its portType, so its request has an empty Body and no examples. The entry names the `binding`, the `portType` and the `operation`. |
| `QNAME_NAMESPACE_MISMATCH` | A WSDL 1.1 binding `type`, or the `message` of a portType operation input, output or fault, `soap:header` or `soap:headerfault`, has a prefix bound to a namespace that defines no portType or message of that local name, so the one of that name in another namespace is used. The entry names the `binding` and the `portType` as written, or the `portType` (or, for a header, the `binding`), the `operation` and the `wsdlMessage` as written (a header is named by its tag as written, e.g. `soap12:header of the input`), and the message names the `wsdl:import` the component was expected from when one with a `location` has that namespace and was not loaded. An unprefixed reference takes the default namespace in scope (Namespaces in XML 1.0, section 6.2), so `type="EchoPortType"` under `xmlns="http://schemas.xmlsoap.org/wsdl/"` is reported too; a reference whose prefix is not declared resolves by local name without a warning. |
| `MESSAGE_NOT_FOUND` | An operation input, output, fault or header references a message that is not defined. |
| `PART_ELEMENT_NOT_FOUND` | A message part references a schema element that is not defined. |
| `PART_TYPE_NOT_FOUND` | A message part references a schema type that is not defined. |
| `XSD_COMPONENT_SKIPPED` | A top-level schema component (`component`, e.g. `complexType ArrayOfString`) could not be converted and was left out; everything else in `wsdl:types` is still converted. The entry also names the `schemaIndex` and the schema's `targetNamespace`. |
| `XSD_SCHEMA_SKIPPED` | A whole schema (`schemaIndex`) could not be converted and was left out; the other schemas are still converted. |
| `XSD_UNRESOLVED_REFERENCE` | A type or element reference (`type`, in `namespace`) could not be resolved; only the elements that use it are affected. |
| `XSD_CONVERSION_FAILED` | The schemas of `wsdl:types` could not be converted, even with the failing parts left out. |
| `PORT_BINDING_NOT_FOUND` | A port references a binding that is not defined. |
| `BINDING_WITHOUT_PORT` | A binding is not referenced by any port, so its endpoint address is unknown. |
| `NO_SERVICE` | The definition has no service. |
| `NO_BINDINGS` | The definition has no bindings. |
| `ELEMENT_NOT_FOUND` | An element or attribute inside a message could not be resolved from the schema (its type, or the element or attribute it references, is not defined), so the generated XML holds a placeholder for it. The entry names the `operation`, `binding`, `part` (`input`, `output`, `fault`, `header` or `headerfault`) and the local `element` or `attribute` name. A part element that is itself missing is reported as `PART_ELEMENT_NOT_FOUND` instead, except for a `soap:headerfault`, whose unresolved message, part or element is reported as `ELEMENT_NOT_FOUND` with `part: 'headerfault'`. |

A placeholder keeps the name and namespace of the element or attribute it stands for, and its text is `The element or type could not be found <QName>`, naming the missing reference as written in the definition: `<tns:colour>The element or type could not be found tns:Colour</tns:colour>` for a child whose type is missing, `<tns:NotDeclared xmlns:tns="urn:ex">The element or type could not be found tns:NotDeclared</tns:NotDeclared>` for a message part whose element is missing.

`syncV3Collection(latest, existing, options)` merges a freshly generated collection into one the user already has, and returns `{ collection }` for the caller to diff. Both collection arguments are `{ collection }` definitions and neither is changed. It follows the spec-to-collection sync of the other specification types.

- Ids are kept on every matched node, and new nodes have no id.
- Requests are matched by name within the same SOAP version. A request whose name changed on either side is matched by its SOAP action.
- The definition owns the request name, description, `url`, `action`, the shape of `body.content`, `settings.soapVersion`, a declared `settings.attachmentMode`, and which examples exist.
- The user keeps headers, scripts, auth, schema, other settings and attachment files.
- Examples are paired by status code in order. Examples with a status code the definition no longer has are removed, and extra examples with a status code it still has are kept.

| Option | Default | When `true` | When `false` |
| --- | --- | --- | --- |
| `syncExamples` | `false` | Sample values from the definition replace the user's values in envelopes, bodies, headers and examples. | The user's values are kept wherever the element or key still exists. |
| `deleteOrphanedRequests` | `false` | Requests and folders the definition no longer has are removed. | They are kept. |

## Command Line Interface

The converter can be used as a CLI tool as well. The following [command line options](#options) are available.

`wsdl2postman [options]`

### Options
- `-v`, `--version`  
  Specifies the version of the converter

- `-s <source>`, `--spec <source>`  
  Used to specify the WSDL specification (file path) which is to be converted

- `-o <destination>`, `--output <destination>`  
  Used to specify the destination file in which the collection is to be written

- `-t`, `--test`  
  Used to test the collection with an in-built sample specification

- `-p`, `--pretty`  
  Used to pretty print the collection object while writing to a file

- `-O`, `--options`
  Used to supply options to the converter, for complete options details see [here](/OPTIONS.md)

- `-c`, `--options-config`  
  Used to supply options to the converter through config file, for complete options details see [here](/OPTIONS.md)

- `-h`, `--help`  
  Specifies all the options along with a few usage examples on the terminal


### Usage

**Sample usage examples of the converter CLI**


- Takes a specification (spec.wsdl) as an input and writes to a file (collection.json) with pretty printing and using provided options
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p -O folderStrategy=Service
```

- Takes a specification (spec.wsdl) as an input and writes a v3 collection of SOAP requests to a file (collection.json)
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p -O requestType=SOAP
```

- Takes a specification (spec.wsdl) as an input and writes to a file (collection.json) with pretty printing and using provided options via config file
```terminal
$ wsdl2postman -s spec.wsdl -o collection.json -p  -c ./examples/cli-options-config.json
```

- Testing the converter
```terminal
$ wsdl2postman --test
```


## Conversion Schema data example values


| *WSDL Type* | *default value* | *note* |
| --- | --- | :---: |
| integer, int, number, decimal, double, float, long, short, unsignedInt, unsignedLong, unsignedShort  | random between 2 and 100 | if there are defined min and max use them and generates random value between those boundaries |
| string |   the word "string" | if there is a pattern a random string that conforms to that pattern, if there is minimum or maximum a string that conforms to that length e.g. the word "string....." for minimum (11) or "str.." for maximum (5)  |
| date | today's date | in xsd dateTime format according to: https://www.w3.org/TR/xmlschema11-2/#date |

An element, sequence, choice or group ref with `maxOccurs` above 1 is written max(2, `minOccurs`) times (copies of a choice cycle through its branches), and nested repeats multiply. No element is written more than 64 times in all: a particle writes at most 64 copies, and fewer inside a repeated parent (64 divided by the number of copies of the parent, at least 1), so a huge `minOccurs` or deeply nested repeats cannot exhaust memory.

- DateTime XSD format
```terminal
-?([1-9][0-9]{3,}||0[0-9]{3})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(Z|(\\+|-)((0[0-9]|1[0-3]):[0-5][0-9]|14:00))?
```
