// SPDX-License-Identifier: Apache-2.0
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.Strictness;
import java.io.IOException;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.NavigableMap;
import java.util.TreeMap;
import org.web3j.abi.EventEncoder;
import org.web3j.abi.FunctionReturnDecoder;
import org.web3j.abi.TypeReference;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Event;
import org.web3j.abi.datatypes.generated.Uint256;

/** Decode only the supplied event projection. Never use balances to infer IDs. */
public final class ExportClaims {
    private static final Gson JSON = new GsonBuilder()
            .setStrictness(Strictness.STRICT).setPrettyPrinting().create();
    private static final Event CLAIM = new Event("AsyncDepositSharesClaimed", List.of(
            new TypeReference<Address>(true) {},
            new TypeReference<Address>(true) {},
            new TypeReference<Uint256>(true) {},
            new TypeReference<Uint256>() {},
            new TypeReference<Uint256>() {}));
    private static final Event DEPOSIT = new Event("Deposit", List.of(
            new TypeReference<Address>(true) {},
            new TypeReference<Address>(true) {},
            new TypeReference<Uint256>() {},
            new TypeReference<Uint256>() {}));
    private static final Event MARKER = new Event("ClaimRequestId", List.of(new TypeReference<Uint256>(true) {}));

    private record Log(String address, String logIndex, List<String> topics, String data, boolean removed,
                       String blockHash, String transactionHash) {}
    private record Receipt(String status, String blockHash, String transactionHash, List<Log> logs) {}
    private record Sample(String profile, String chainId, String vault, String controller,
                          String receiver, Receipt receipt) {}
    private record Branch(Receipt receipt) {}
    private record History(String chainId, String vault, String holder, Branch first, Branch canonical) {}
    private record Row(String logIndex, String requestId, String assets, String shares) {}
    // Gson omits absent members. A deposit projection never has a claims array.
    private record Export(String chainId, String blockHash, String transactionHash,
                          String vault, String controller, String receiver, List<Row> claims, List<Row> deposits) {}

    private static String lower(String text) { return text.toLowerCase(Locale.ROOT); }

    private static boolean matches(Log log, String vault, String topic) {
        return log != null && vault.equalsIgnoreCase(log.address()) && !log.topics().isEmpty()
                && topic.equalsIgnoreCase(log.topics().getFirst());
    }

    private static String indexed(Log log, Event event, int parameter) {
        String word = log.topics().get(parameter + 1);
        if (!word.matches("0x[0-9a-fA-F]{64}")) throw new IllegalArgumentException("Malformed indexed field");
        return FunctionReturnDecoder.decodeIndexedValue(
                word, event.getIndexedParameters().get(parameter)).getValue().toString();
    }

    private static NavigableMap<BigInteger, Log> ordered(Receipt receipt) {
        if (!"0x1".equals(receipt.status()) || receipt.logs().size() > 4096)
            throw new IllegalArgumentException("Expected a successful bounded receipt");
        var byIndex = new TreeMap<BigInteger, Log>();
        for (Log log : receipt.logs()) {
            if (log.removed() || !log.logIndex().matches("0x(0|[1-9a-fA-F][0-9a-fA-F]{0,63})")
                    || (log.blockHash() != null && !log.blockHash().equalsIgnoreCase(receipt.blockHash()))
                    || (log.transactionHash() != null && !log.transactionHash().equalsIgnoreCase(receipt.transactionHash())))
                throw new IllegalArgumentException("Conflicting log identity at " + log.logIndex());
            if (byIndex.put(new BigInteger(log.logIndex().substring(2), 16), log) != null)
                throw new IllegalArgumentException("Duplicate log index " + log.logIndex());
        }
        return byIndex;
    }

    private static Export decode(Sample sample) {
        Receipt receipt = sample.receipt();
        var byIndex = ordered(receipt);
        Event event = switch (sample.profile()) {
            case "plether" -> CLAIM;
            case "compact", "deposit" -> DEPOSIT;
            default -> throw new IllegalArgumentException("Unknown profile");
        };
        boolean compact = sample.profile().equals("compact");
        boolean aggregate = sample.profile().equals("deposit");
        String topic = EventEncoder.encode(event);
        String markerTopic = EventEncoder.encode(MARKER);
        int markers = 0;
        List<Row> rows = new ArrayList<>();
        for (var pair : byIndex.entrySet()) {
            Log log = pair.getValue();
            if (compact && matches(log, sample.vault(), markerTopic)) markers++;
            if (!matches(log, sample.vault(), topic)) continue;
            if (log.topics().size() != 1 + event.getIndexedParameters().size()
                    || !log.data().matches("0x[0-9a-fA-F]{128}")
                    || !log.topics().get(1).startsWith("0x" + "0".repeat(24))
                    || !log.topics().get(2).startsWith("0x" + "0".repeat(24))
                    || !sample.controller().equalsIgnoreCase(indexed(log, event, 0))
                    || !sample.receiver().equalsIgnoreCase(indexed(log, event, 1))) {
                throw new IllegalArgumentException("Unexpected event at " + log.logIndex());
            }
            String index = lower(log.logIndex());
            String id = null;
            if (compact) {
                Log marker = byIndex.get(pair.getKey().add(BigInteger.ONE));
                if (!matches(marker, sample.vault(), markerTopic) || marker.topics().size() != 2
                        || !"0x".equals(marker.data()))
                    throw new IllegalArgumentException("Missing or malformed marker after " + index);
                index = lower(marker.logIndex());
                id = indexed(marker, MARKER, 0);
                if ("0".equals(id)) throw new IllegalArgumentException("Zero marker ID");
            } else if (!aggregate) {
                id = indexed(log, event, 2);
            }
            var amounts = FunctionReturnDecoder.decode(log.data(), event.getNonIndexedParameters());
            rows.add(new Row(index, id, amounts.get(0).getValue().toString(), amounts.get(1).getValue().toString()));
        }
        if (rows.isEmpty() || (compact && markers != rows.size()))
            throw new IllegalArgumentException("Empty event stream or unpaired markers");
        return new Export(sample.chainId(), lower(receipt.blockHash()), lower(receipt.transactionHash()),
                lower(sample.vault()), lower(sample.controller()), lower(sample.receiver()),
                aggregate ? null : rows, aggregate ? rows : null);
    }

    private static void exportBranch(Path output, String name, History history, Branch branch) throws IOException {
        Sample sample = new Sample("plether", history.chainId(), history.vault(),
                history.holder(), history.holder(), branch.receipt());
        Files.writeString(output.resolve(name + ".json"), JSON.toJson(decode(sample)) + "\n");
    }

    private static void exportCase(Path input, Path output) throws IOException {
        if (!Files.isRegularFile(input) || Files.size(input) > 4 * 1024 * 1024)
            throw new IOException("Expected a case file up to 4 MiB");
        var sample = JSON.fromJson(Files.readString(input), Sample.class);
        Files.writeString(output, JSON.toJson(decode(sample)) + "\n");
    }

    public static void main(String[] args) throws IOException {
        if (args.length == 3 && "--case".equals(args[0])) {
            Path output = Files.createDirectories(Path.of(args[2])).resolve("rows.json");
            exportCase(Path.of(args[1]), output);
            return;
        }
        Path examples = Path.of(args[0]);
        Path output = Files.createDirectories(Path.of(args[1]));
        for (String name : List.of("plether", "revisit", "rounded", "compact", "altitude", "centrifuge",
                "zero-id", "mixed-ids", "tied")) {
            exportCase(examples.resolve(name + ".json"), output.resolve(name + ".json"));
        }
        History history = JSON.fromJson(Files.readString(Path.of(args[2])), History.class);
        exportBranch(output, "before", history, history.first());
        exportBranch(output, "after", history, history.canonical());
        History inclusion = JSON.fromJson(Files.readString(Path.of(args[3])), History.class);
        exportBranch(output, "inclusion-before", inclusion, inclusion.first());
        exportBranch(output, "inclusion-after", inclusion, inclusion.canonical());
    }
}
