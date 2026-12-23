using System.Text.Json;
using System.Text.Json.Nodes;

namespace ImmichFrame.WebApi.Services;

/// <summary>
/// Describes what changed between two raw settings documents in short, human lines for the
/// admin's history ("Layout: single → splitview", "Account 2 added"). Secret values never
/// appear: a changed secret is reported as "ApiKey changed".
/// <para>
/// Given a <see cref="ValueIds"/>, a secret or list line also says which value it went from and
/// to, as numbers ("AuthenticationSecret changed [2 → 1]", 0 for none), and "back" when the new
/// value is one the setting had before ("AuthenticationSecret set back [0 → 1]"). That is how
/// the history can tell an undone secret change from a new secret without showing either.
/// </para>
/// </summary>
public static class SettingsDiff
{
    private static readonly HashSet<string> SecretKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "ApiKey", "AuthenticationSecret", "AdminPassword", "WeatherApiKey"
    };

    private const int MaxValueLength = 40;

    public static List<string> Describe(string? previousJson, string currentJson) =>
        Describe(previousJson, currentJson, ids: null);

    /// <summary>
    /// As <see cref="Describe(string?, string)"/>, numbering secret and list values with
    /// <paramref name="ids"/>, which remembers the versions described before this one.
    /// </summary>
    public static List<string> Describe(string? previousJson, string currentJson, ValueIds? ids)
    {
        var changes = new List<string>();
        var current = Parse(currentJson);
        var previous = Parse(previousJson);

        DescribeObject(previous?["General"] as JsonObject, current?["General"] as JsonObject, prefix: "", changes, ids);

        var oldAccounts = (previous?["Accounts"] as JsonArray ?? new JsonArray()).Select(n => n as JsonObject).ToList();
        var newAccounts = (current?["Accounts"] as JsonArray ?? new JsonArray()).Select(n => n as JsonObject).ToList();
        var (pairs, added, removed) = MatchAccounts(oldAccounts, newAccounts);
        foreach (var (o, n) in pairs)
        {
            DescribeObject(oldAccounts[o], newAccounts[n], $"{Label(newAccounts[n] ?? oldAccounts[o], n)}: ", changes, ids);
        }

        foreach (var n in added)
        {
            changes.Add($"{Label(newAccounts[n], n, hostIfUnnamed: true)} added");
        }

        foreach (var o in removed)
        {
            changes.Add($"{Label(oldAccounts[o], o, hostIfUnnamed: true)} removed");
        }

        return changes;
    }

    /// <summary>
    /// "Account 2" with the account's name at the time when it has one ("Account 2 \"Grandma\""),
    /// so a later rename or removal can't relabel the history.
    /// </summary>
    private static string Label(JsonObject? account, int index, bool hostIfUnnamed = false)
    {
        var name = Text(account, "Name")?.Trim();
        // An unnamed account that's gone (or new) can't be named from the current list later: its
        // server's host says which one it was ("Account 3 \"immich.example.com\" removed").
        if (string.IsNullOrEmpty(name) && hostIfUnnamed
            && Uri.TryCreate(Text(account, "ImmichServerUrl")?.Trim(), UriKind.Absolute, out var url))
        {
            name = url.IsDefaultPort ? url.Host : $"{url.Host}:{url.Port}";
        }

        return string.IsNullOrEmpty(name) ? $"Account {index + 1}" : $"Account {index + 1} \"{name.Replace("\"", "'")}\"";
    }

    /// <summary>
    /// Which old account became which new one: the same name on the same server, else the same
    /// server and key, else the rest in order. By position alone, removing the first account
    /// would read as every later account turning into the one before it.
    /// </summary>
    internal static (List<(int Old, int New)> Pairs, List<int> Added, List<int> Removed) MatchAccounts(
        List<JsonObject?> before, List<JsonObject?> after)
    {
        var pairs = new List<(int Old, int New)>();
        var usedOld = new HashSet<int>();
        var usedNew = new HashSet<int>();

        void Pair(Func<JsonObject?, JsonObject?, bool> same)
        {
            for (var n = 0; n < after.Count; n++)
            {
                if (usedNew.Contains(n)) continue;
                for (var o = 0; o < before.Count; o++)
                {
                    if (usedOld.Contains(o) || !same(before[o], after[n])) continue;
                    pairs.Add((o, n));
                    usedOld.Add(o);
                    usedNew.Add(n);
                    break;
                }
            }
        }

        static bool Eq(string? a, string? b) => !string.IsNullOrEmpty(a) && string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
        Pair((a, b) => Eq(Text(a, "Name")?.Trim(), Text(b, "Name")?.Trim()) && Text(a, "ImmichServerUrl") == Text(b, "ImmichServerUrl"));
        Pair((a, b) => Text(a, "ImmichServerUrl") == Text(b, "ImmichServerUrl")
                       && (Eq(Text(a, "ApiKey"), Text(b, "ApiKey")) || Eq(Text(a, "ApiKeyFile"), Text(b, "ApiKeyFile"))));

        var restOld = Enumerable.Range(0, before.Count).Where(o => !usedOld.Contains(o)).ToList();
        var restNew = Enumerable.Range(0, after.Count).Where(n => !usedNew.Contains(n)).ToList();
        var common = Math.Min(restOld.Count, restNew.Count);
        for (var i = 0; i < common; i++) pairs.Add((restOld[i], restNew[i]));

        return (pairs.OrderBy(p => p.New).ToList(), restNew.Skip(common).ToList(), restOld.Skip(common).ToList());
    }

    private static string? Text(JsonObject? obj, string key)
    {
        if (obj == null) return null;
        foreach (var (k, v) in obj)
        {
            if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase))
                return v is JsonValue value && value.TryGetValue<string>(out var s) ? s : null;
        }
        return null;
    }

    private static void DescribeObject(JsonObject? before, JsonObject? after, string prefix, List<string> changes, ValueIds? ids)
    {
        var keys = new List<string>();
        foreach (var (key, _) in after ?? new JsonObject()) keys.Add(key);
        foreach (var (key, _) in before ?? new JsonObject())
        {
            if (!keys.Contains(key)) keys.Add(key);
        }

        foreach (var key in keys)
        {
            var oldValue = before?[key];
            var newValue = after?[key];
            if (JsonNode.DeepEquals(oldValue, newValue) || (IsEmpty(oldValue) && IsEmpty(newValue)))
            {
                continue;
            }

            if (SecretKeys.Contains(key))
            {
                changes.Add($"{prefix}{key} {(IsEmpty(newValue) ? "removed" : IsEmpty(oldValue) ? "set" : "changed")}{Tokens(ids, prefix, key, oldValue, newValue)}");
            }
            else if (oldValue is JsonArray || newValue is JsonArray || oldValue is JsonObject || newValue is JsonObject)
            {
                changes.Add($"{prefix}{key} changed{Tokens(ids, prefix, key, oldValue, newValue)}");
            }
            else
            {
                changes.Add($"{prefix}{key}: {Format(oldValue)} → {Format(newValue)}");
            }
        }
    }

    /// <summary>" back [2 → 1]": the values' numbers, and whether the new one was seen before.</summary>
    private static string Tokens(ValueIds? ids, string prefix, string key, JsonNode? oldValue, JsonNode? newValue)
    {
        if (ids == null) return "";
        var back = !IsEmpty(newValue) && ids.Seen(prefix, key, newValue);
        return $"{(back ? " back" : "")} [{ids.IdOf(key, oldValue)} → {ids.IdOf(key, newValue)}]";
    }

    /// <summary>
    /// Numbers for the values of secrets and lists across a run of versions, oldest first: equal
    /// values get the same number (per setting name, so they stay comparable across a rename or
    /// a move in the list) and no value gets 0. Values are never kept in any other form than the
    /// documents already hold.
    /// </summary>
    public sealed class ValueIds
    {
        private readonly Dictionary<string, Dictionary<string, int>> _ids = new(StringComparer.OrdinalIgnoreCase);

        // Values each setting had in the versions remembered so far, by where it sits ("" for
        // General, "Account 2 \"Grandma\": " for an account), so another account's equal list
        // isn't taken for this one's coming back.
        private readonly HashSet<string> _seen = new(StringComparer.Ordinal);

        internal int IdOf(string key, JsonNode? value)
        {
            if (IsEmpty(value)) return 0;
            if (!_ids.TryGetValue(key, out var values))
            {
                values = new Dictionary<string, int>(StringComparer.Ordinal);
                _ids[key] = values;
            }

            var json = value!.ToJsonString();
            if (!values.TryGetValue(json, out var id))
            {
                id = values.Count + 1;
                values[json] = id;
            }

            return id;
        }

        internal bool Seen(string prefix, string key, JsonNode? value) =>
            _seen.Contains(SeenKey(prefix, key, value));

        private static string SeenKey(string prefix, string key, JsonNode? value) =>
            $"{prefix}{key.ToLowerInvariant()}\n{value?.ToJsonString()}";

        /// <summary>Takes in one version's values, after it has been described.</summary>
        public void Remember(string json)
        {
            var document = Parse(json);
            Take(document?["General"] as JsonObject, "");
            var accounts = (document?["Accounts"] as JsonArray ?? new JsonArray()).Select(n => n as JsonObject).ToList();
            for (var i = 0; i < accounts.Count; i++)
            {
                Take(accounts[i], $"{Label(accounts[i], i)}: ");
            }
        }

        private void Take(JsonObject? settings, string prefix)
        {
            foreach (var (key, value) in settings ?? new JsonObject())
            {
                if (IsEmpty(value) || !(SecretKeys.Contains(key) || value is JsonArray || value is JsonObject)) continue;
                IdOf(key, value);
                _seen.Add(SeenKey(prefix, key, value));
            }
        }
    }

    private static bool IsEmpty(JsonNode? node) =>
        node == null
        || (node is JsonValue v && v.TryGetValue<string>(out var s) && string.IsNullOrEmpty(s))
        || (node is JsonArray a && a.Count == 0);

    private static string Format(JsonNode? node)
    {
        if (IsEmpty(node)) return "(empty)";
        var text = node is JsonValue v && v.TryGetValue<string>(out var s) ? s : node!.ToJsonString();
        return text.Length > MaxValueLength ? text[..(MaxValueLength - 1)] + "…" : text;
    }

    private static JsonNode? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return JsonNode.Parse(json);
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
