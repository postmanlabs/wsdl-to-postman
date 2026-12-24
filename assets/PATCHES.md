# Local patches to xsd2jsonschemafaker.js

`xsd2jsonschemafaker.js` is a bundled build of xsd2jsonschema and json-schema-faker. The changes below were made
directly in the bundle. Re-apply each one if the bundle is ever regenerated. Every patched spot carries a comment
with the marker `[local patch]`.

## NamespaceManager.resolveForwardReferences

- **What changed.** Each `this.resolveForwardReference(fRef)` call is wrapped in a `try`/`catch`. A reference that
  cannot be resolved is pushed to `this.unresolvedForwardReferences` as
  `{ fullTypeName, namespace, filename, message }` (the array is reset at the start of the method) and keeps its
  `FORWARD_REFERENCE#...` `$ref`, instead of the error leaving the `forEach`.
- **Why.** One forward reference that cannot be resolved (a dangling self-named reference such as
  `<element name="Code" type="tns:Code"/>`, or an element reference cycle) used to abort `processAllSchemas` for
  every schema of `wsdl:types`, so every element and type was lost. `lib/XSDToJsonSchemaParser.js` reads
  `unresolvedForwardReferences` after `processAllSchemas` and reports each entry as an `XSD_UNRESOLVED_REFERENCE`
  warning; `SchemaBuilderXSD.processTypeNotFound` handles the unresolved `$ref` per element.
- **Guarded by.** `test/unit/generationFixes/03-schemaIsolation.test.js`: "local patch of
  NamespaceManager.resolveForwardReferences" and the `i3-dangling-self-reference.wsdl` and
  `i3-element-reference-cycle.wsdl` tests fail without it.
