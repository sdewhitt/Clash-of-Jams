import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import type { ScenarioWithAuthor } from "@/lib/scenarios/searchCache";

export type ScenarioSelection = {
    scenarioId: string;
    scenarioVersionId: string;
};

type InvitationMatchProps = {
    value: ScenarioSelection | null;
    onChange: (selection: ScenarioSelection) => void;
    disabled?: boolean;
};

export function InvitationMatchScenarioPicker({ value, onChange, disabled }: InvitationMatchProps) {
    const [rows, setRows] = useState<ScenarioWithAuthor[] | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [search, setSearch] = useState("");
    const [instrument, setInstrument] = useState("");

    useEffect(() => {
        let active = true;

        apiFetch<ScenarioWithAuthor[]>("/scenarios/scenario_with_author")
            .then((result) => {
                if (active) setRows(result);
            })
            .catch(() => {
                if (active) setLoadError(true);
            });

        return () => {
            active = false;
        };
    }, []);

    if (loadError) return <p role="alert">Unable to load scenarios.</p>;

    if (!rows) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-4">
                <div className="h-32 w-32 animate-spin rounded-full border-10 border-contrast-start border-t-transparent"></div>
                <p className="text-center text-4xl py-4">
                    Loading scenarios...
                </p>
            </div>
        );
    }

    const playable = rows.filter(({ scenario }) => scenario.currentVersionId);
    const instruments = [...new Set(playable.map(({ scenario }) => scenario.instrument))].sort();
    const query = search.trim().toLowerCase();

    const visible = playable.filter(({ scenario, authorName }) => {
        const matchesSearch =
            scenario.title.toLowerCase().includes(query) ||
            authorName.toLowerCase().includes(query);

        return matchesSearch && (!instrument || scenario.instrument === instrument);
    });

    return (
        <fieldset disabled={disabled} className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-row">
                <label className="flex flex-col m-4 w-4/6 gap-2">
                    <p className="text-md text-ink font-bold">Search by title or author:</p>
                    <input 
                        value={search} 
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search by Scenario Title or Author..."
                        autoComplete="off"
                        className={`
                            px-2 py-2
                            rounded-lg
                            bg-contrast-middle
                            text-inverse-ink
                            outline-2
                            outline-contrast-start
                            focus:outline-none
                            focus:ring-3
                            focus:ring-contrast-end
                            transition-all
                        `}
                    />
                </label>

                <label className="flex flex-col w-2/6 m-4 gap-2">
                    <p className="text-md text-ink font-bold">Instrument:</p>
                    <select 
                        value={instrument} 
                        onChange={(event) => setInstrument(event.target.value)}
                        required
                        className={`
                            px-2 py-2
                            rounded-lg
                            bg-contrast-middle
                            text-inverse-ink
                            outline-2
                            outline-contrast-start
                            focus:outline-none
                            focus:ring-3
                            focus:ring-contrast-end
                            transition-all
                        `}
                    >
                        <option value="">All instruments</option>
                        {instruments.map((name) => (
                            <option key={name} value={name}>{name}</option>
                        ))}
                    </select>
                </label>
            </div>
            
            {visible.length === 0 && <p>No scenarios match your filters.</p>}
            
            <ul className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto p-1">
                {visible.map(({ scenario, authorName }) => {
                    const versionId = scenario.currentVersionId;
                    if (!versionId) return null;

                    const isSelected = value?.scenarioId === scenario.id;

                    return (
                        <li key={scenario.id}>
                            <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() =>
                                    onChange({
                                        scenarioId: scenario.id,
                                        scenarioVersionId: versionId,
                                    })
                                }
                                className={`
                                    flex w-full 
                                    items-center justify-between 
                                    gap-3 px-4 py-3
                                    rounded-xl border-2
                                    bg-radial
                                    from-contrast-start
                                    via-contrast-middle 
                                    to-contrast-end
                                    text-left text-ink
                                    transition-colors 
                                    disabled:opacity-70
                                    ${
                                        isSelected
                                            ? "border-contrast-base-start brightness-70"
                                            : "border-transparent bg-base-middle hover:border-contrast-middle"
                                    }`}
                            >
                                <span className="min-w-0">
                                    <span className="block truncate font-semibold">
                                        {scenario.title}
                                    </span>
                                    <span className="mt-1 block text-sm text-inverse-ink">
                                        {authorName} · <span className="capitalize">{scenario.instrument}</span>
                                    </span>
                                </span>

                                {isSelected && (
                                    <span
                                        aria-hidden="true"
                                        className="shrink-0 rounded-full bg-base-start px-2.5 py-1
                                            text-xs font-semibold text-ink"
                                    >
                                        ✓ Selected
                                    </span>
                                )}
                            </button>
                        </li>
                    );
                })}
            </ul>
        </fieldset>
    );
}