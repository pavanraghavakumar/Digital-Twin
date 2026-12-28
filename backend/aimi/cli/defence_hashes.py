"""Immutable defence upgrade allowlist. Never learn accepted hashes from an installation.

Each tuple records the legacy version, SHA-256 of legacy ZIP and canonical manifest,
then SHA-256 of the replacement ZIP and canonical manifest. Rebuild with
aimi.dt.packages.build_package on pristine fixtures from 485067fe940df04a64966152aff31d19401a6db5
and this release. A changed package must use a reviewed version and an explicit new upgrade.
"""

TARGET = "1.1.0"
# The first two-exercise installer used format 2.4. Computed from the pristine
# fixtures/EX-NORTH-01 tree in 8b3e0911b23e022c874b75bb74eaa41a460da576.
EARLIER = {
    "EX-NORTH-01": (
        "1.0.0",
        "592165b0b69d0e9e41338fc5477291d0636a0098e61aa49d8379dfddd0233e44",
        "5119ef052588e84d1d179a4a9109c97187d896595209e794fa221ca585a5852b",
    )
}
PINS = {
    "EX-AIR-01": (
        "1.0.0",
        "50a8a02b695365dac7b97ceb5b7e9076f33fdc88e5d304f99c1a89ecf731016e",
        "a68db17f286ab5f8142eede3471ab59f3307e543d65ea636f77bb22c6319e489",
        "3f63d64f1d9def2d9a2b6df2d4f44853add52dce039b55e5c577bc2289642324",
        "b164cfe1592ed60c59318b0d714102526ca8fb94c1152d129da984c80c798100",
    ),
    "EX-BRIDGE-01": (
        "1.0.0",
        "afeee2c994669ffdcbbc84049d9946c4c46613db4d9317a685b7548c5515d641",
        "287ffb8c1b757b7beea4314b44db5d73b6933f10c3a2e3994aabadc19e070ee1",
        "d423116d9a9fabd09798a132f14a7dbdb82b57921431fc40429f912918981d1b",
        "eb64be2c071c6ffe7eca7efcbebccabc3d4004e5a1f4f05d58c85e9a60df7f2c",
    ),
    "EX-DEPOT-01": (
        "1.0.0",
        "c4add660d0fd0881dcfc6f08bf51a81f658c2cda03ca6f21fe3d6d8a3cd6b202",
        "0b4aa3d4cd98f1b00583bbf08d5d547f638f568ba2b2d88bc053b2ab6db9083d",
        "c8a88f01cccabf85c3f7559a9361e313fa0a17e2ca44f2263abe5a0e8aec13d9",
        "4583a6bd9bd7127dda4278ce530ff4ee0eb651e48eb49d13b886bc610fa2266b",
    ),
    "EX-DOCK-01": (
        "1.0.0",
        "e6580737655f4ba0ec59c07cb63fcf1e220be5d9bccadb39aedf979cd8be78c7",
        "3026e7269a8cb9292f466fe90ffdc11d10b4f6a77c20da63a2367c3a8f42a1c2",
        "f1a90b006c3f0c748966eea2e8ab7ffb0e6e7a76f1ae822f67b0b749b5e84f70",
        "6af10dac1f798a067c8a8c143179664fae3ea57cf549718c8ea2f0695a26ad86",
    ),
    "EX-FIRE-01": (
        "1.0.0",
        "f93c1f2fcbf6b75806ef3461044986cc7a802f13fe6f75225d054a73f93475d8",
        "c13854ccfc1fea2005578ed70015778c52cde108af1001438e6f0777f79f88b7",
        "ec0de80624a9ccdde59328b9348823b6348add9c6b5dac93c60f004894052147",
        "8163c496c764c0461e9f8f3a423d4bd7c441f76c816af19ce7d9c2062baed132",
    ),
    "EX-FLOOD-01": (
        "1.0.0",
        "b7e0473279fa31449f8f6cbe27619c676645691a85d12b519de56ad385487069",
        "a849769ba9b2f85980bb1a7b78d3183bd75744b9e960dd9668a3bed908cc6ae4",
        "00e0364cd1bee9414bc824e7deaac27201a818da0fd6694cb9365b4f625f3ad1",
        "ad77a2a42d830d7c50cf3fce9e684225e7c2ce481f02a47cadaab719f778d381",
    ),
    "EX-ISLAND-01": (
        "1.0.0",
        "a9a0beb239faaf4a1764f34497b95dcf5be1909e2e5e8ca734d4302e52381623",
        "8535b546acbf162a784f8a12ab6862221822645e8b89932fcb7e9a4e8793fc5b",
        "43b2eececd36d0410dd7924116188f9adbd3efd4afc37deb45fb5d2404dca0a5",
        "2ecfb6430b8e01ca8ba9524ff9e474a4474bfd97820d5ec57901d3a4649aad22",
    ),
    "EX-LANTERN-01": (
        "1.0.0",
        "7f0e99fcf58446954d3bbcb3cf56eaf5c32a91b9fc6669e4194a2adf3d22aa19",
        "bc7d5ad4555819c69bcd8f4c7f773f90e01038afd164fb9c86d80321abd65aff",
        "0be432e297f6eb149429736ac1762f7c5515de0af5287977dd6574cbe58db4cc",
        "d12d1ae0de3d1a4808c23fbcb22fe9754fdaa0eeee03e417fa3ab31c14acdb7f",
    ),
    "EX-LIFT-01": (
        "1.0.0",
        "bcdd0ccd55cdeaf66df40f2219464e8fc015d7e5e643249f838868627cf4f645",
        "b6a6de0c08a17edcfb2e52d50389878e1406021fe10c901e8a8898541ec2fdee",
        "ec11b0ab706555cd58df9b66447fc966801eca855e41b6654bf0bc942d7a1642",
        "83a740e41adb4827759feae3172256f64cd3cf836c7d121c0617410674a35952",
    ),
    "EX-NORTH-01": (
        "1.0.1",
        "baa2ffabf0c8a6d28a34f18b9ca9468bf0912983fcf4e59e5797a7d483ae1d7d",
        "33506056d6cf32df8949eea31926fa59dbc7244d36c76030407e95e8b1e9a213",
        "4a9eb6dec419d10afde52e0883eaf56a14852604573e00e97d90559188c9e55e",
        "76571054c769e93d8bd249699e60a5ceca3f55762474b378a76b10fa68772ecb",
    ),
    "EX-PORT-01": (
        "1.0.0",
        "cfcdb4319c9fe6b339c182e12ecde79f50977407c6805b01936021c3d3e371ee",
        "b53fd7a990d20066f19f3615d21738f9043c837ffe34b7c685c8f8615ae3302e",
        "e23710f8681bb63a06c63f0440333c4fd8b63a6cea54ef415f0d3225dd221a21",
        "10c2c6814eb1b756b83526cf8a6f831c2b0069a676b883a17da4ef625191b641",
    ),
    "EX-REEF-01": (
        "1.0.0",
        "369d5b006c0e847f9746109310dcf668b10a3833910c1e53eec5ca6e506ea227",
        "1324ddf6ebdf4e9562f1fda6987fa0c7a99fcbb2b8017c29ad788838f23a2ccf",
        "286eba6fea81a4a327a3f2b91a4574c647d3ded94b84e117564373de7663ae71",
        "854d76efc620a86b4a7e2c804ff0c3bbd0960326b498d6e02817e2bcff3b0546",
    ),
    "EX-RUNWAY-01": (
        "1.0.0",
        "6deff930a1c35d9a40739a6ceed0362f3cbe4b9de9f349b4b6b8bf381653fba6",
        "f5b213177abab8a458ea03b3ed99c4db1508d6887bee03c479df513117c3231b",
        "c7c75f5c3457eb42ebf61c7f304b8cf683dc4946f500815fac845540e31f2d5c",
        "a6f60fe94be169b04eb2d46d26c27846cc6d2c450c73d2725e2139bb1ad5b0e2",
    ),
    "EX-TRAIL-01": (
        "1.0.0",
        "c784e75a1d330c0e6342eaa3f8c3decb712611487549c9ae322c763c42a72568",
        "bc125292f6a94ec7307edfee238f1a89451809ade8c2f6e46aa22c3c359373ca",
        "6ffcfe3769315963c8250fe1c4a8fa8197d04fe7bc95905204e973b8a6cfede1",
        "ba2ba8447eb38aafd5853fc71ef954d7d66c92461bf2aa3800ba2ef3bc6e1bc5",
    ),
    "EX-YARD-01": (
        "1.0.0",
        "2f8ec6f7d1e11b4ffb5ae7faf598c44d4c9cf96c32976d765479149881ffcb60",
        "a571d88523b03cc7caeb9182b32d70a2325f92da4865e69f0927950e42d1c52a",
        "f1e5ad8bc073437fe9d82b1090c76897eb3a1dc06e1a8b4a494ed34c9c5a47da",
        "4e8e4512a5a9551bc29c6b83d8daea05b5bb696d9436212f5df14007904a81c1",
    ),
}
