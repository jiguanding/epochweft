// SPDX-License-Identifier: Apache-2.0
import io.naryo.domain.common.event.ContractEventStatus;
import io.naryo.domain.common.event.EventName;
import io.naryo.domain.event.contract.ContractEvent;
import java.math.BigInteger;
import java.util.HashMap;
import java.util.Scanner;
import java.util.Set;
import java.util.UUID;

public final class InclusionProbe {
    public static void main(String[] args) {
        var prior = new HashMap<String, String>();
        var node = new UUID(0, 1);
        int matched = 0;
        try (var input = new Scanner(System.in)) {
            while (input.hasNextLine()) {
                String[] f = input.nextLine().split("\\t");
                var event = new ContractEvent(node, new EventName("AsyncDepositSharesClaimed"),
                        Set.of(), f[1], new BigInteger(f[2]), new BigInteger(f[3]), f[4], f[5], f[6],
                        ContractEventStatus.UNCONFIRMED, new BigInteger(f[7]));
                String key = event.getKey();
                if (!key.equals(f[1] + ":" + f[2]) || !event.getBlockHash().equals(f[4])) {
                    throw new AssertionError("Unexpected event identity");
                }
                if (f[0].equals("first")) {
                    if (prior.put(key, event.getBlockHash()) != null) throw new AssertionError("Duplicate");
                } else {
                    String old = prior.remove(key);
                    if (old == null || old.equals(event.getBlockHash())) throw new AssertionError(key);
                    System.out.println(key + " " + old + " -> " + event.getBlockHash());
                    matched++;
                }
            }
        }
        if (matched != 3 || !prior.isEmpty()) throw new AssertionError("Expected three pairs");
    }
}
