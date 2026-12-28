// SPDX-License-Identifier: Apache-2.0
import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.Strictness;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.web3j.abi.EventEncoder;
import org.web3j.abi.FunctionReturnDecoder;
import org.web3j.abi.TypeReference;
import org.web3j.abi.datatypes.Address;
import org.web3j.abi.datatypes.Event;
import org.web3j.abi.datatypes.generated.Uint256;

/** A second decoder for the bundled Plether fixtures. Only read receipt data and scope. */
public final class ExportClaims {
    private static final Gson JSON = new GsonBuilder()
            .setStrictness(Strictness.STRICT).setPrettyPrinting().create();
    private static final Event CLAIM = new Event("AsyncDepositSharesClaimed", List.of(
            new TypeReference<Address>(true) {},
            new TypeReference<Address>(true) {},
            new TypeReference<Uint256>(true) {},
            new TypeReference<Uint256>() {},
            new TypeReference<Uint256>() {}));
    private static final String TOPIC = EventEncoder.encode(CLAIM);

    private record Log(String address, String logIndex, List<String> topics, String data, boolean removed) {}
    private record Receipt(String status, String blockHash, String transactionHash, List<Log> logs) {}
    private record Sample(String profile, String chainId, String vault, String controller,
                          String receiver, Receipt receipt) {}
    private record Branch(Receipt receipt) {}
    private record History(String chainId, String vault, String holder, Branch first, Branch canonical) {}
    private record Row(String logIndex, String requestId, String assets, String shares) {}
    private record Export(String chainId, String blockHash, String transactionHash,
                          String vault, String controller, String receiver, List<Row> claims) {}

    private static String indexed(Log log, int parameter) {
        return FunctionReturnDecoder.decodeIndexedValue(
                log.topics().get(parameter + 1), CLAIM.getIndexedParameters().get(parameter))
                .getValue().toString();
    }

    private static Export decode(Sample sample) {
        Receipt receipt = sample.receipt();
        if (!"plether".equals(sample.profile()) || !"0x1".equals(receipt.status())) {
            throw new IllegalArgumentException("Expected a successful Plether fixture");
        }
        List<Row> rows = new ArrayList<>();
        for (Log log : receipt.logs()) {
            if (!sample.vault().equalsIgnoreCase(log.address()) || log.topics().isEmpty()
                    || !TOPIC.equalsIgnoreCase(log.topics().getFirst())) continue;
            if (log.removed() || log.topics().size() != 4 || log.data().length() != 130
                    || !sample.controller().equalsIgnoreCase(indexed(log, 0))
                    || !sample.receiver().equalsIgnoreCase(indexed(log, 1))) {
                throw new IllegalArgumentException("Unexpected claim at " + log.logIndex());
            }
            var amounts = FunctionReturnDecoder.decode(log.data(), CLAIM.getNonIndexedParameters());
            rows.add(new Row(log.logIndex(), indexed(log, 2), amounts.get(0).getValue().toString(),
                    amounts.get(1).getValue().toString()));
        }
        if (rows.isEmpty()) throw new IllegalArgumentException("No async claims in fixture");
        return new Export(sample.chainId(), receipt.blockHash(), receipt.transactionHash(),
                sample.vault(), sample.controller(), sample.receiver(), rows);
    }

    private static void exportBranch(Path output, String name, History history, Branch branch) throws IOException {
        Sample sample = new Sample("plether", history.chainId(), history.vault(),
                history.holder(), history.holder(), branch.receipt());
        Files.writeString(output.resolve(name + ".json"), JSON.toJson(decode(sample)) + "\n");
    }

    public static void main(String[] args) throws IOException {
        Path examples = Path.of(args[0]);
        Path output = Files.createDirectories(Path.of(args[1]));
        for (String name : List.of("plether", "revisit")) {
            Sample sample = JSON.fromJson(Files.readString(examples.resolve(name + ".json")), Sample.class);
            Files.writeString(output.resolve(name + ".json"), JSON.toJson(decode(sample)) + "\n");
        }

        History history = JSON.fromJson(Files.readString(Path.of(args[2])), History.class);
        exportBranch(output, "before", history, history.first());
        exportBranch(output, "after", history, history.canonical());
        History inclusion = JSON.fromJson(Files.readString(Path.of(args[3])), History.class);
        exportBranch(output, "inclusion-before", inclusion, inclusion.first());
        exportBranch(output, "inclusion-after", inclusion, inclusion.canonical());
    }
}
