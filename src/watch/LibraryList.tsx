import { activityParts, matchingSidebarEntries, sidebarEntries, sidebarKinds, sidebarKind, libraryCategories, type LibrarySource } from "./library-catalogue.ts";
import { LibrarySymbol } from "./LibrarySymbol.tsx";
import { LibrarySection } from "./LibrarySection.tsx";

export function LibraryList({ query, onAdd, adding, remaining }: {
    query: string;
    onAdd: (source: LibrarySource) => void;
    adding?: LibrarySource;
    remaining: number;
}) {
    const results = matchingSidebarEntries(query);
    const searching = results !== sidebarEntries;
    if (!results.length) return <p className="library-announcement" role="status">No matching elements</p>;

    return <div className="compact-library">
        {libraryCategories.map(({ id, label, initiallyOpen }) => {
            const entries = results.filter((entry) => entry.category === id);
            if (!entries.length) return null;
            return <LibrarySection key={searching ? `${id}-${query}` : id} category={id} title={label} count={entries.length}
                context="sidebar" initiallyOpen={initiallyOpen} forceOpen={searching}>
                {sidebarKinds.map((kind) => {
                    const choices = entries.filter((entry) => sidebarKind(entry.source) === kind);
                    if (!choices.length) return null;
                    return <div className="library-part-group" key={kind}>
                        <h3>{kind}</h3>
                        <ul>{choices.map((entry) => {
                            const slots = activityParts[entry.source] ? 2 : 1;
                            return <li key={entry.source} className="compact-library-item">
                                <button type="button" className="compact-library-row" disabled={adding !== undefined || remaining < slots}
                                    aria-label={`Add ${entry.label.toLowerCase()}`}
                                    data-tooltip={slots === 2 ? `Add ${entry.label.toLowerCase()} with its icon` : `Add ${entry.label.toLowerCase()}`}
                                    onClick={() => onAdd(entry.source)}>
                                    <LibrarySymbol source={entry.source} /><span>{entry.label}</span><span className="compact-library-action" aria-hidden="true">+</span>
                                </button>
                            </li>;
                        })}</ul>
                    </div>;
                })}
            </LibrarySection>;
        })}
    </div>;
}
