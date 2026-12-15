# Knowledge Library

Use **Apps → Discover → Knowledge Library** to review and install the plugin. Add the layout to a Project. Choose a personal or active Project root, then filter records by title, category or type. Open a record and choose a connected record to follow a link in either direction. **Back to records** returns keyboard focus to the list.

Use **Settings → Knowledge** to connect a personal store. The library reads existing records and relationships. It works without an embedding model. Creating notes, indexing and granting access stay with the host or the app that writes the records.

## Customize the view

The [layout](layout.json) mounts the [library](src/KnowledgeLibrary.tsx). The published Station SDK supplies root, graph and record queries and the recall components. The plugin owns the record filter, connected records and [responsive styles](src/knowledge-library.css). The graph helps you navigate. Record details come from the selected root's adapter. The root picker is a convenience filter. The host enforces access.

From the repository root, use Node 24 and a development Station with an isolated home.

```sh
npm run dependencies:ci
npm run check
station target
station plugin preview ./plugins/knowledge-library
station plugin install ./plugins/knowledge-library
```

For the underlying store and registration contract see the [Station Knowledge guide](https://github.com/kontourai/station/blob/main/docs/guides/knowledge.md).
